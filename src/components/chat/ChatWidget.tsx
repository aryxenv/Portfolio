import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ChatOverlayBar } from "./ChatOverlayBar";
import { ChatSelectionBadge } from "./ChatSelectionBadge";
import {
  type ChatMessageData,
  getStoredSessionId,
  fetchChatHistory,
  deleteChatSession,
  streamChatMessage,
} from "../../lib/chat-api";
import "./chat.css";

const LazyChatSidebar = lazy(() => import("./ChatSidebar"));

let sidebarPreloaded = false;
function preloadChatSidebar() {
  if (sidebarPreloaded) return;
  sidebarPreloaded = true;
  void import("./ChatSidebar");
}

export const ChatWidget: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageData[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const openSidebar = useCallback(() => {
    preloadChatSidebar();
    setHasOpened(true);
    setIsOpen(true);
  }, []);

  // Restore session and pull conversation history on initial mount
  useEffect(() => {
    const savedSid = getStoredSessionId();
    if (savedSid) {
      setSessionId(savedSid);
      fetchChatHistory(savedSid).then((history) => {
        if (history && history.length > 0) {
          const formatted: ChatMessageData[] = history.map((msg, idx) => ({
            id: `hist-${idx}-${Date.now()}`,
            role: msg.role,
            content: msg.content,
            blocks: msg.blocks,
          }));
          setMessages(formatted);
        }
      });
    }
  }, []);

  // Synchronize body class for desktop screen push effect and mobile scroll lock across navigations
  useEffect(() => {
    const syncBodyClass = () => {
      if (isOpen) {
        document.body.classList.add("chat-sidebar-open");
      } else {
        document.body.classList.remove("chat-sidebar-open");
      }
    };

    syncBodyClass();

    const handleBeforeSwap = (event: Event) => {
      const e = event as unknown as { newDocument?: Document };
      if (isOpen && e.newDocument?.body) {
        e.newDocument.body.classList.add("chat-sidebar-open");
      }
    };

    const handlePageLoad = () => {
      syncBodyClass();
    };

    document.addEventListener("astro:before-swap", handleBeforeSwap);
    document.addEventListener("astro:after-swap", handlePageLoad);
    document.addEventListener("astro:page-load", handlePageLoad);

    return () => {
      document.removeEventListener("astro:before-swap", handleBeforeSwap);
      document.removeEventListener("astro:after-swap", handlePageLoad);
      document.removeEventListener("astro:page-load", handlePageLoad);
      document.body.classList.remove("chat-sidebar-open");
    };
  }, [isOpen]);

  // Handle ESC key to close sidebar
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  const handleSendMessage = useCallback(
    async (queryText: string) => {
      if (!queryText.trim() || isStreaming) return;

      // Automatically open side panel if not already open
      openSidebar();
      setIsStreaming(true);

      const userMsgId = `user-${Date.now()}`;
      const assistantMsgId = `assistant-${Date.now()}`;

      const userMsg: ChatMessageData = {
        id: userMsgId,
        role: "user",
        content: queryText.trim(),
      };

      const assistantMsg: ChatMessageData = {
        id: assistantMsgId,
        role: "assistant",
        content: "",
        blocks: [],
        isStreaming: true,
      };

      setMessages((prev) => [...prev, userMsg, assistantMsg]);

      // Abort any ongoing stream
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      await streamChatMessage({
        query: queryText,
        sessionId,
        signal: controller.signal,
        onSessionId: (newSid) => {
          setSessionId(newSid);
        },
        onChunk: (chunk) => {
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId
                ? { ...msg, content: msg.content + chunk }
                : msg,
            ),
          );
        },
        onEvent: (event) => {
          if (event.type === "text") {
            setMessages((prev) =>
              prev.map((msg) => {
                if (msg.id !== assistantMsgId) return msg;
                const blocks = [...(msg.blocks || [])];
                const lastBlock = blocks[blocks.length - 1];
                if (lastBlock && lastBlock.type === "text") {
                  blocks[blocks.length - 1] = {
                    ...lastBlock,
                    content: lastBlock.content + event.delta,
                  };
                } else {
                  blocks.push({ type: "text", content: event.delta });
                }
                return {
                  ...msg,
                  blocks,
                };
              }),
            );
          } else if (event.type === "tool_call") {
            setMessages((prev) =>
              prev.map((msg) => {
                if (msg.id !== assistantMsgId) return msg;
                const blocks = [...(msg.blocks || [])];
                const blockId = event.call_id || event.id;
                const existingIdx = blocks.findIndex(
                  (b) =>
                    b.type === "tool_call" &&
                    (b.id === blockId ||
                      (blockId &&
                        b.id.startsWith("temp-") &&
                        b.name === event.name)),
                );

                const hasArgs =
                  event.args &&
                  (typeof event.args !== "object" ||
                    Object.keys(event.args).length > 0);

                const existing = blocks[existingIdx];
                if (existing && existing.type === "tool_call") {
                  blocks[existingIdx] = {
                    ...existing,
                    id: blockId || existing.id,
                    name: event.name || existing.name,
                    args: hasArgs ? event.args : existing.args,
                    status: event.status || existing.status,
                  };
                } else {
                  blocks.push({
                    type: "tool_call",
                    id: blockId || `temp-${Date.now()}`,
                    name: event.name,
                    args: event.args,
                    status: "running",
                  });
                }
                return { ...msg, blocks };
              }),
            );
          } else if (event.type === "tool_result") {
            setMessages((prev) =>
              prev.map((msg) => {
                if (msg.id !== assistantMsgId) return msg;
                const hasArgs =
                  event.args &&
                  (typeof event.args !== "object" ||
                    Object.keys(event.args).length > 0);
                const blocks = (msg.blocks || []).map((b) =>
                  b.type === "tool_call" &&
                  (b.id === event.call_id || !event.call_id)
                    ? {
                        ...b,
                        status: "completed" as const,
                        ...(hasArgs ? { args: event.args } : {}),
                      }
                    : b,
                );
                return { ...msg, blocks };
              }),
            );
          }
        },
        onDone: () => {
          setIsStreaming(false);
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMsgId ? { ...msg, isStreaming: false } : msg,
            ),
          );
        },
        onError: (cleanError) => {
          setIsStreaming(false);
          setMessages((prev) =>
            prev.map((msg) => {
              if (msg.id !== assistantMsgId) return msg;
              const blocks = (msg.blocks || [])
                .filter(
                  (b) =>
                    !(
                      b.type === "text" &&
                      b.content.trim() === cleanError.trim()
                    ),
                )
                .map((b) =>
                  b.type === "tool_call" && b.status === "running"
                    ? { ...b, status: "error" as const }
                    : b,
                );
              return {
                ...msg,
                content: cleanError,
                blocks,
                isStreaming: false,
                isError: true,
              };
            }),
          );
        },
      });
    },
    [sessionId, isStreaming, openSidebar],
  );

  const handleStopStreaming = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
    setMessages(
      (prev) =>
        prev
          .map((msg) => {
            if (!msg.isStreaming) return msg;
            const hasContent = msg.content && msg.content.trim().length > 0;
            const hasBlocks = msg.blocks && msg.blocks.length > 0;
            if (!hasContent && !hasBlocks) {
              return null;
            }
            return { ...msg, isStreaming: false };
          })
          .filter(Boolean) as ChatMessageData[],
    );
  }, []);

  const handleClearChat = useCallback(async () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setIsStreaming(false);
    if (sessionId) {
      deleteChatSession(sessionId);
    }
    setSessionId(null);
    setMessages([]);
  }, [sessionId]);

  return (
    <>
      <ChatOverlayBar
        isOpen={isOpen}
        isStreaming={isStreaming}
        onOpen={openSidebar}
        onSendMessage={handleSendMessage}
        onStopStreaming={handleStopStreaming}
        onPreload={preloadChatSidebar}
      />
      {(hasOpened || isOpen) && (
        <Suspense fallback={null}>
          <LazyChatSidebar
            isOpen={isOpen}
            messages={messages}
            isStreaming={isStreaming}
            onClose={() => setIsOpen(false)}
            onClear={handleClearChat}
            onSendMessage={handleSendMessage}
            onStopStreaming={handleStopStreaming}
          />
        </Suspense>
      )}
      <ChatSelectionBadge
        onSendMessage={handleSendMessage}
        isStreaming={isStreaming}
      />
    </>
  );
};
