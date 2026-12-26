"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import ProfileMenu from "../components/ProfileMenu";
import DeliveryAddressBar, { type SavedAddress } from "../components/DeliveryAddressBar";
import OrderTrackingCard from "../components/OrderTrackingCard";
import {
  DEFAULT_TIME_SUGGESTIONS,
  getTimeOfDaySuggestions,
} from "@/lib/time-suggestions";

interface ToolTraceEntry {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  error?: string;
}

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTraceEntry[];
  orderId?: string;
  pending?: boolean;
}

interface CartItem {
  id: string;
  dishId: string;
  name: string;
  vegType: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

interface CartState {
  cartId: string | null;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpenNow: boolean;
  } | null;
  items: CartItem[];
  itemCount: number;
  total: number;
  highValue: boolean;
  highValueThreshold: number;
  etaMinutes: number | null;
}

interface OrderPreviewState {
  confirmationId: string;
  expiresAt: string;
  restaurant: { id: string; name: string };
  items: CartItem[];
  total: number;
  etaMinutes: number | null;
  highValue: boolean;
  highValueThreshold: number;
  warning: string | null;
}

const STARTER_PROMPTS = [
  "Spicy veg under ₹300",
  "Suggest something under 30 minutes",
  "What's in my cart?",
];

function renderInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-neutral-950">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderFormattedText(text: string) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className="space-y-3">
      {blocks.map((block, bIdx) => {
        const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
        const listLines = lines.filter((l) => /^[-•*]\s+/.test(l));

        if (listLines.length > 0 && listLines.length === lines.length) {
          return (
            <ul key={bIdx} className="space-y-1.5 pl-1">
              {lines.map((line, lIdx) => (
                <li
                  key={lIdx}
                  className="flex items-start gap-2.5 text-[14.5px] leading-6 text-neutral-800"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#F25C05] mt-2.5 shrink-0" />
                  <span>{renderInlineBold(line.replace(/^[-•*]\s+/, ""))}</span>
                </li>
              ))}
            </ul>
          );
        }

        return (
          <div key={bIdx} className="space-y-1.5">
            {lines.map((line, lIdx) => {
              if (/^[-•*]\s+/.test(line)) {
                return (
                  <div
                    key={lIdx}
                    className="flex items-start gap-2.5 pl-1 text-[14.5px] leading-6 text-neutral-800"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F25C05] mt-2.5 shrink-0" />
                    <span>{renderInlineBold(line.replace(/^[-•*]\s+/, ""))}</span>
                  </div>
                );
              }
              return (
                <p key={lIdx} className="text-[14.5px] leading-6 text-neutral-800">
                  {renderInlineBold(line)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function ChatContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQueryRef = useRef(searchParams.get("q")?.trim() || "");
  const initialCityRef = useRef(searchParams.get("city")?.trim() || "");
  const autoSentRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const [authStatus, setAuthStatus] = useState<"loading" | "signed-in" | "signed-out">("loading");
  const [profileSummary, setProfileSummary] = useState<{
    diet: string;
    allergens: string[];
    city: string | null;
    address: string | null;
    budget: number;
  } | null>(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [cart, setCart] = useState<CartState | null>(null);
  const [preview, setPreview] = useState<OrderPreviewState | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [confirmHighValue, setConfirmHighValue] = useState(false);
  const [cartError, setCartError] = useState("");
  const [orderSuccess, setOrderSuccess] = useState<{ id: string; total: number } | null>(null);
  const [openTraceMsgIds, setOpenTraceMsgIds] = useState<Record<string, boolean>>({});
  const [expandedToolKey, setExpandedToolKey] = useState<string | null>(null);
  const [updatingDishId, setUpdatingDishId] = useState<string | null>(null);
  const [cutleryNeeded, setCutleryNeeded] = useState(false);
  const [showCookingNote, setShowCookingNote] = useState(false);
  const [cookingNote, setCookingNote] = useState("");
  // Chat-detected allergens banner
  const [detectedAllergensBanner, setDetectedAllergensBanner] = useState<string[]>([]);
  const [missingProfileFields, setMissingProfileFields] = useState<string[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [addressWarning, setAddressWarning] = useState<string>("");
  const [timeSuggestions, setTimeSuggestions] = useState(DEFAULT_TIME_SUGGESTIONS);
  const [usualOrder, setUsualOrder] = useState<{
    restaurantId: string;
    restaurantName: string;
    orderCount: number;
    items: Array<{ dishId: string; name: string; quantity: number }>;
  } | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const [speakerEnabled, setSpeakerEnabled] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const speakerEnabledRef = useRef(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    speakerEnabledRef.current = speakerEnabled;
    if (!speakerEnabled && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
    }
  }, [speakerEnabled]);

  useEffect(() => {
    setTimeSuggestions(getTimeOfDaySuggestions());
    return () => {
      recognitionRef.current?.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  }, []);

  const speakReply = useCallback((rawText: string) => {
    if (!speakerEnabledRef.current) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setVoiceError("Read-aloud is not supported in this browser.");
      return;
    }
    const clean = rawText
      .replace(/\*\*/g, "")
      .replace(/`/g, "")
      .replace(/₹/g, "rupees ")
      .replace(/[#_]/g, "")
      .trim();
    if (!clean) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = "en-IN";
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }, []);

  const handleMicClick = useCallback(() => {
    setVoiceError("");
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    if (typeof window === "undefined") return;
    type SpeechRecognitionLike = {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onstart: (() => void) | null;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: ((e: { error: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError("Voice input is not supported in this browser. Try Chrome, or type your message.");
      return;
    }

    try {
      const baseText = input.trim();
      const rec = new SpeechRec();
      rec.lang = "en-IN";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onstart = () => setListening(true);
      rec.onresult = (event) => {
        const results = event.results as ArrayLike<
          ArrayLike<{ transcript: string }> & { isFinal?: boolean }
        >;
        if (!results || results.length === 0) return;

        // Collect only the latest final transcript — never append cumulative
        // chunks onto `prev`, which caused "Hey Hey what Hey what are...".
        let latestFinal = "";
        for (let i = 0; i < results.length; i++) {
          const item = results[i];
          if (item?.isFinal === false) continue;
          const text = item?.[0]?.transcript?.trim() || "";
          if (text) {
            // Keep the longest/latest phrase to avoid Chrome's cumulative duplicates
            latestFinal = text;
          }
        }

        if (latestFinal) {
          // Put text in the input box for review — NEVER auto-send
          setInput(baseText ? `${baseText} ${latestFinal}` : latestFinal);
        }
      };
      rec.onerror = (event) => {
        setListening(false);
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          setVoiceError("Microphone permission denied. Allow mic access in your browser, or type your message.");
        } else if (event.error === "no-speech") {
          setVoiceError("No speech detected. Please try speaking again, or type your message.");
        } else {
          setVoiceError("Could not capture voice right now. Please try again or type your message.");
        }
      };
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      rec.start();
    } catch {
      setListening(false);
      setVoiceError("Could not start voice input. You can keep typing normally.");
    }
  }, [listening, input]);

  const loadCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as CartState;
        setCart(data);
      }
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      try {
        const res = await fetch("/api/profile", { cache: "no-store" });
        if (!active) return;
        if (!res.ok) {
          setAuthStatus("signed-out");
          return;
        }
        const profile = await res.json();

        // Check profile completeness — show a banner instead of redirecting
        const completeRes = await fetch("/api/profile/complete", { cache: "no-store" });
        if (completeRes.ok) {
          const { complete, missing } = await completeRes.json();
          if (!complete && Array.isArray(missing)) {
            setMissingProfileFields(missing);
          } else {
            setMissingProfileFields([]);
          }
        }

        setProfileSummary({
          diet: profile.diet,
          allergens: profile.allergens || [],
          city: profile.city || null,
          address: profile.address || null,
          budget: profile.budget ?? 500,
        });
        setAuthStatus("signed-in");
        await loadCart();
        // G2: load preference memory ("your usual from ...?")
        fetch("/api/orders/usual", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (active && d?.usual && Array.isArray(d.usual.items) && d.usual.items.length > 0) {
              setUsualOrder(d.usual);
            }
          })
          .catch(() => {});
      } catch {
        if (!active) return;
        setAuthStatus("signed-out");
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [loadCart, router]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, activeTool]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || sending) return;

      setInput("");
      setSending(true);
      setActiveTool(null);

      const userMsg: UiMessage = {
        id: `u_${Date.now()}`,
        role: "user",
        content: text,
      };
      const assistantId = `a_${Date.now() + 1}`;
      const assistantPlaceholder: UiMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        toolCalls: [],
        pending: true,
      };

      const historyPayload = [...messages, userMsg].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: historyPayload,
            city: initialCityRef.current || profileSummary?.city || undefined,
            selectedAddressId: selectedAddressId || undefined,
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({ error: "Chat request failed" }));
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    content: errData.error || "Something went wrong.",
                    pending: false,
                  }
                : m
            )
          );
          return;
        }

        const reader = res.body?.getReader();
        if (!reader) {
          throw new Error("Streaming response unavailable");
        }

        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            let event: Record<string, unknown>;
            try {
              event = JSON.parse(trimmed) as Record<string, unknown>;
            } catch {
              continue;
            }

            if (event.type === "tool_call") {
              setActiveTool(String(event.name || "tool"));
            } else if (event.type === "tool_result" && event.entry) {
              const entry = event.entry as ToolTraceEntry;
              setActiveTool(null);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, toolCalls: [...(m.toolCalls ?? []), entry] }
                    : m
                )
              );
            } else if (event.type === "cart" && event.cart) {
              setCart(event.cart as CartState);
              setPreview(null);
            } else if (event.type === "preview" && event.preview) {
              setPreview(event.preview as OrderPreviewState);
              setConfirmHighValue(false);
              setCartError("");
              setOrderSuccess(null);
            } else if (event.type === "order" && typeof event.orderId === "string") {
              const orderId = event.orderId;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, orderId } : m
                )
              );
            } else if (event.type === "text") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, content: String(event.text ?? ""), pending: false }
                    : m
                )
              );
            } else if (event.type === "error") {
              setActiveTool(null);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        content: String(event.error ?? "Failed to get a response."),
                        pending: false,
                      }
                    : m
                )
              );
            } else if (event.type === "done") {
              setActiveTool(null);
              const finalReplyText = String(event.reply ?? "");
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        content: finalReplyText || m.content,
                        pending: false,
                      }
                    : m
                )
              );
              if (finalReplyText) {
                speakReply(finalReplyText);
              }
              // Show allergen banner if new allergens were detected
              if (Array.isArray(event.detectedAllergens) && (event.detectedAllergens as unknown[]).length > 0) {
                const savedAllergens = new Set(profileSummary?.allergens ?? []);
                const newOnes = (event.detectedAllergens as string[]).filter(
                  (a) => !savedAllergens.has(a)
                );
                if (newOnes.length > 0) {
                  setDetectedAllergensBanner(newOnes);
                }
              }
            }
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Network error";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: message, pending: false }
              : m
          )
        );
      } finally {
        setActiveTool(null);
        setSending(false);
        await loadCart();
      }
    },
    [messages, sending, loadCart, profileSummary?.city, selectedAddressId, speakReply]
  );

  // Auto-send query coming from the homepage craving box (?q=...)
  useEffect(() => {
    if (
      authStatus === "signed-in" &&
      initialQueryRef.current &&
      !autoSentRef.current
    ) {
      autoSentRef.current = true;
      sendMessage(initialQueryRef.current);
    }
  }, [authStatus, sendMessage]);

  async function handleUpdateQuantity(dishId: string, nextQty: number) {
    if (updatingDishId) return;
    setCartError("");
    setUpdatingDishId(dishId);
    try {
      const res =
        nextQty <= 0
          ? await fetch(`/api/cart/items/${encodeURIComponent(dishId)}`, {
              method: "DELETE",
            })
          : await fetch(`/api/cart/items/${encodeURIComponent(dishId)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ quantity: nextQty }),
            });
      const data = await res.json();
      if (!res.ok) {
        setCartError(data.error || "Could not update quantity.");
        return;
      }
      setCart(data as CartState);
      setPreview(null);
    } catch {
      setCartError("Could not update quantity.");
    } finally {
      setUpdatingDishId(null);
    }
  }

  async function handlePreviewOrder() {
    setCartError("");
    setOrderSuccess(null);
    setConfirmHighValue(false);
    setPreviewLoading(true);
    try {
      const res = await fetch("/api/orders/preview", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setCartError(data.error || "Could not preview order.");
        return;
      }
      setPreview(data as OrderPreviewState);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : "Could not preview order.");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handlePlaceOrder() {
    if (!preview) return;
    setCartError("");
    setPlacing(true);
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmationId: preview.confirmationId,
          confirmHighValue: preview.highValue ? confirmHighValue : false,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCartError(data.error || "Could not place order.");
        return;
      }
      setOrderSuccess({ id: data.id, total: data.total });
      setPreview(null);
      setConfirmHighValue(false);
      await loadCart();
    } catch (err) {
      setCartError(err instanceof Error ? err.message : "Could not place order.");
    } finally {
      setPlacing(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
  }

  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 text-neutral-900">
      {/* Header */}
      <header className="w-full bg-[#F25C05] shrink-0">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-18 sm:h-20 flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-2.5 text-white">
            <span className="w-9 h-9 rounded-xl bg-white flex items-center justify-center shadow-sm">
              <svg
                className="w-5 h-5 text-[#F25C05]"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 2c.6 4.4 2.6 6.4 7 7-4.4.6-6.4 2.6-7 7-.6-4.4-2.6-6.4-7-7 4.4-.6 6.4-2.6 7-7Z" />
                <circle cx="18.5" cy="18.5" r="2" />
              </svg>
            </span>
            <span className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Twiggy Genie
            </span>
          </Link>

          <nav className="flex items-center gap-2.5">
            {authStatus === "signed-in" ? (
              <ProfileMenu onLogout={handleLogout} />
            ) : (
              <Link
                href="/auth/login"
                className="px-4 py-2 rounded-xl bg-neutral-950 hover:bg-neutral-800 text-white text-sm font-semibold transition"
              >
                Sign in
              </Link>
            )}
          </nav>
        </div>
      </header>

      {authStatus === "loading" ? (
        <main className="flex-1 flex items-center justify-center p-8 text-neutral-600">
          Loading Genie chat...
        </main>
      ) : authStatus === "signed-out" ? (
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="bg-white border border-neutral-200 rounded-2xl p-8 max-w-md w-full text-center shadow-sm">
            <h1 className="text-2xl font-bold text-neutral-950 mb-2">
              Sign in to chat with Genie
            </h1>
            <p className="text-neutral-600 text-sm mb-6">
              Your diet, allergens, city, and budget are enforced automatically
              when you order.
            </p>
            <div className="flex gap-3 justify-center">
              <Link
                href="/auth/login"
                className="px-6 py-2.5 rounded-xl bg-[#F25C05] hover:bg-[#D95004] text-white text-sm font-semibold transition"
              >
                Sign in
              </Link>
              <Link
                href="/"
                className="px-6 py-2.5 rounded-xl bg-neutral-950 hover:bg-neutral-800 text-white text-sm font-semibold transition"
              >
                Home
              </Link>
            </div>
          </div>
        </main>
      ) : (
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Chat column */}
          <section className="lg:col-span-8 flex flex-col bg-white border border-neutral-200 rounded-3xl shadow-sm overflow-hidden min-h-[70vh] max-h-[82vh]">
            {/* Profile guardrails bar */}
            {profileSummary && (
              <div className="px-5 py-3 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center gap-2 text-xs font-medium text-neutral-700">
                <span className="font-bold text-neutral-950">Active guardrails:</span>
                <span className="px-2.5 py-1 rounded-full bg-green-100 text-green-800 capitalize">
                  {profileSummary.diet}
                </span>
                {profileSummary.allergens.length > 0 ? (
                  <span className="px-2.5 py-1 rounded-full bg-orange-100 text-[#D95004]">
                    No {profileSummary.allergens.join(", ")}
                  </span>
                ) : (
                  <span className="px-2.5 py-1 rounded-full bg-neutral-200 text-neutral-700">
                    No allergens set
                  </span>
                )}
                {(profileSummary.city || initialCityRef.current) && (
                  <span className="px-2.5 py-1 rounded-full bg-neutral-200 text-neutral-800">
                    {profileSummary.city || initialCityRef.current}
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-full bg-neutral-200 text-neutral-800">
                  Budget ₹{profileSummary.budget}
                </span>
              </div>
            )}

            {/* Delivery address bar (saved Home / Work / Other + geolocation) */}
            <DeliveryAddressBar
              selectedAddressId={selectedAddressId}
              fallbackCity={profileSummary?.city || initialCityRef.current}
              onSelectAddress={(addr: SavedAddress, meta) => {
                setSelectedAddressId(addr.id);
                setProfileSummary((prev) =>
                  prev
                    ? { ...prev, city: addr.city, address: addr.addressLine }
                    : prev
                );
                // Clear "missing: address" from the Complete profile banner once saved
                if (addr.addressLine.trim().length >= 10) {
                  setMissingProfileFields((prev) =>
                    prev.filter((f) => f !== "address" && f !== "city")
                  );
                }
                // Changing address invalidates any active preview confirmation
                setPreview(null);
                if (meta?.warning) {
                  setAddressWarning(meta.warning);
                } else {
                  setAddressWarning("");
                }
                if (meta?.cartCleared) {
                  loadCart();
                }
              }}
            />

            {addressWarning && (
              <div className="px-5 py-2.5 border-b border-amber-200 bg-amber-50 flex items-center justify-between gap-2 text-xs text-amber-900">
                <span>{addressWarning}</span>
                <button
                  type="button"
                  onClick={() => setAddressWarning("")}
                  className="font-bold text-amber-800 hover:text-amber-950 cursor-pointer"
                  aria-label="Dismiss warning"
                >
                  ×
                </button>
              </div>
            )}

            {/* Complete profile banner */}
            {missingProfileFields.length > 0 && (
              <div className="px-5 py-3 border-b border-orange-200 bg-orange-50 flex flex-wrap items-center gap-3 text-xs text-orange-950">
                <span>
                  <strong>Complete your profile</strong> before adding items to cart
                  (missing: {missingProfileFields.join(", ")}).
                </span>
                <Link
                  href="/setup?from=chat"
                  className="ml-auto px-3 py-1.5 rounded-lg bg-[#F25C05] hover:bg-[#D95004] text-white font-semibold transition"
                >
                  Complete profile
                </Link>
              </div>
            )}

            {/* Detected allergens banner */}
            {detectedAllergensBanner.length > 0 && (
              <div className="px-5 py-3 border-b border-amber-200 bg-amber-50 flex flex-wrap items-start gap-2 text-xs text-amber-900">
                <span>
                  🛡️ Allergen(s) <strong>{detectedAllergensBanner.join(", ")}</strong> detected
                  in this chat — enforced this session.
                  Chat cannot remove saved profile allergens — edit your profile to do that.
                </span>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={async () => {
                      const savedAllergens = profileSummary?.allergens ?? [];
                      const merged = [...new Set([...savedAllergens, ...detectedAllergensBanner])];
                      await fetch("/api/profile", {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ allergens: merged }),
                      });
                      setDetectedAllergensBanner([]);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-amber-200 hover:bg-amber-300 text-amber-900 font-semibold transition cursor-pointer"
                  >
                    Save to profile
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetectedAllergensBanner([])}
                    className="text-amber-700 hover:text-amber-950 font-bold cursor-pointer"
                    aria-label="Dismiss banner"
                  >
                    ×
                  </button>
                </div>
              </div>
            )}

            {/* Message list */}
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
              {messages.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center text-center py-10">
                  <h1 className="text-2xl font-extrabold text-neutral-950 mb-2">
                    What are you craving?
                  </h1>
                  <p className="text-sm text-neutral-600 max-w-md mb-6">
                    Genie searches open restaurants, checks your diet and
                    allergens in code, and always shows a preview before placing
                    an order.
                  </p>
                  {usualOrder && (
                    <button
                      type="button"
                      onClick={() => {
                        const itemList = usualOrder.items
                          .map((i) => `${i.quantity}x ${i.name}`)
                          .join(", ");
                        sendMessage(
                          `My usual from ${usualOrder.restaurantName}: ${itemList}. Check if it's open and safe for me, then show a preview.`
                        );
                      }}
                      className="mb-5 px-4 py-2.5 rounded-2xl border border-[#F25C05]/40 bg-orange-50 hover:bg-orange-100 text-left transition cursor-pointer max-w-md"
                    >
                      <p className="text-xs font-bold text-[#D95004]">
                        Your usual from {usualOrder.restaurantName}?
                      </p>
                      <p className="text-xs text-neutral-700 mt-0.5">
                        {usualOrder.items
                          .map((i) => `${i.quantity}x ${i.name}`)
                          .join(", ")}
                      </p>
                    </button>
                  )}

                  <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 mb-2">
                    {timeSuggestions.label}
                  </p>
                  <div className="flex flex-wrap gap-2 justify-center">
                    {timeSuggestions.chips.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => sendMessage(prompt)}
                        className="px-4 py-2 rounded-full border border-neutral-300 bg-white hover:border-[#F25C05] hover:text-[#F25C05] text-sm font-medium text-neutral-800 transition cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((msg) => {
                const traceCount = msg.toolCalls?.length ?? 0;
                const hasBlocked = Boolean(msg.toolCalls?.some((t) => !t.ok));
                const traceOpen = Boolean(openTraceMsgIds[msg.id]);

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-3 text-[14.5px] leading-6 ${
                        msg.role === "user"
                          ? "bg-neutral-950 text-white font-medium whitespace-pre-wrap"
                          : "bg-white border border-neutral-200/80 shadow-xs text-neutral-800"
                      }`}
                    >
                      {msg.pending && !msg.content ? (
                        <span className="text-neutral-500">
                          {activeTool ? "Checking options..." : "Thinking..."}
                        </span>
                      ) : msg.role === "assistant" ? (
                        renderFormattedText(msg.content)
                      ) : (
                        msg.content
                      )}
                    </div>

                    {/* Live Order Tracking Card */}
                    {msg.role === "assistant" && msg.orderId && (
                      <div className="mt-2 w-full">
                        <OrderTrackingCard orderId={msg.orderId} />
                      </div>
                    )}

                    {/* Collapsible tool-call trace (hidden by default for clean chat) */}
                    {msg.role === "assistant" && traceCount > 0 && (
                      <div className="mt-1.5 max-w-[92%]">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenTraceMsgIds((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-neutral-500 hover:text-neutral-800 transition cursor-pointer"
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              hasBlocked ? "bg-red-500" : "bg-green-500"
                            }`}
                          />
                          <span>
                            {traceOpen
                              ? "Hide details"
                              : `Show details (${traceCount} step${traceCount === 1 ? "" : "s"})`}
                          </span>
                          <span aria-hidden="true">{traceOpen ? "▴" : "▾"}</span>
                        </button>

                        {traceOpen && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {msg.toolCalls!.map((tc, idx) => {
                              const key = `${msg.id}-${idx}`;
                              const expanded = expandedToolKey === key;
                              return (
                                <div key={key} className="max-w-full">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedToolKey(expanded ? null : key)
                                    }
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                                      tc.ok
                                        ? "bg-neutral-50 border-neutral-200 text-neutral-700 hover:border-neutral-400"
                                        : "bg-red-50 border-red-200 text-red-700"
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        tc.ok ? "bg-green-500" : "bg-red-500"
                                      }`}
                                    />
                                    <span>{tc.name}</span>
                                    <span className="font-normal text-neutral-500">
                                      · {tc.summary}
                                    </span>
                                  </button>
                                  {expanded && (
                                    <pre className="mt-1 p-2.5 rounded-lg bg-neutral-950 text-neutral-100 text-[11px] overflow-x-auto max-w-md">
                                      {JSON.stringify(
                                        {
                                          args: tc.args,
                                          ok: tc.ok,
                                          summary: tc.summary,
                                          ...(tc.error ? { error: tc.error } : {}),
                                        },
                                        null,
                                        2
                                      )}
                                    </pre>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>

            {/* Voice status / error message */}
            {(voiceError || listening) && (
              <div
                className={`px-4 py-2 border-t text-xs flex items-center justify-between gap-2 ${
                  listening
                    ? "bg-orange-50 border-orange-200 text-[#D95004]"
                    : "bg-amber-50 border-amber-200 text-amber-900"
                }`}
              >
                <span>
                  {listening
                    ? "Listening (en-IN)... Speak now. Text will appear in the box for review."
                    : voiceError}
                </span>
                {voiceError && (
                  <button
                    type="button"
                    onClick={() => setVoiceError("")}
                    aria-label="Dismiss voice message"
                    className="font-bold cursor-pointer"
                  >
                    ×
                  </button>
                )}
              </div>
            )}

            {/* Input bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="p-3 sm:p-4 border-t border-neutral-200 bg-white flex items-center gap-2"
            >
              <button
                type="button"
                onClick={handleMicClick}
                disabled={sending}
                aria-label={listening ? "Stop listening" : "Voice input"}
                title={listening ? "Stop listening" : "Speak (en-IN) — text is not auto-sent"}
                className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition cursor-pointer disabled:opacity-40 ${
                  listening
                    ? "bg-[#F25C05] border-[#F25C05] text-white animate-pulse"
                    : "bg-white border-neutral-300 text-neutral-700 hover:border-[#F25C05] hover:text-[#F25C05]"
                }`}
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" x2="12" y1="19" y2="22" />
                </svg>
              </button>

              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask Genie (e.g. 'make it two', 'preview order', 'yes')"
                className="flex-1 min-w-0 px-4 py-3 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05] text-sm sm:text-base"
                disabled={sending}
              />

              <button
                type="button"
                onClick={() => setSpeakerEnabled((v) => !v)}
                aria-label={speakerEnabled ? "Mute reply speech" : "Read replies aloud"}
                aria-pressed={speakerEnabled}
                title={speakerEnabled ? "Read replies aloud: ON" : "Read replies aloud: OFF"}
                className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition cursor-pointer ${
                  speakerEnabled
                    ? "bg-orange-50 border-[#F25C05] text-[#D95004]"
                    : "bg-white border-neutral-300 text-neutral-500 hover:border-neutral-400 hover:text-neutral-800"
                }`}
              >
                {speakerEnabled ? (
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <line x1="22" x2="16" y1="9" y2="15" />
                    <line x1="16" x2="22" y1="9" y2="15" />
                  </svg>
                )}
              </button>

              {speaking && (
                <button
                  type="button"
                  onClick={stopSpeaking}
                  aria-label="Stop speaking"
                  title="Stop reading aloud"
                  className="w-11 h-11 rounded-xl border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 flex items-center justify-center shrink-0 transition cursor-pointer"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                </button>
              )}

              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="px-5 sm:px-6 py-3 rounded-xl bg-[#F25C05] hover:bg-[#D95004] disabled:bg-orange-300 text-white font-semibold text-sm transition cursor-pointer disabled:cursor-not-allowed shrink-0"
              >
                {sending ? "..." : "Send"}
              </button>
            </form>
          </section>

          {/* Live Cart Panel */}
          <aside className="lg:col-span-4">
            <div className="bg-white border border-neutral-200 rounded-3xl shadow-sm p-6 sticky top-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-extrabold text-neutral-950">
                  Live Cart
                </h2>
                <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-orange-50 text-[#F25C05]">
                  {cart?.itemCount ?? 0} item(s)
                </span>
              </div>

              {!cart || cart.items.length === 0 ? (
                <p className="text-sm text-neutral-500 py-6 text-center">
                  Your cart is empty. Ask Genie to find something tasty.
                </p>
              ) : (
                <>
                  {cart.restaurant && (
                    <div className="mb-4 pb-3 border-b border-neutral-200">
                      <p className="font-bold text-neutral-950">
                        {cart.restaurant.name}
                      </p>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        {cart.restaurant.cuisine} · {cart.restaurant.city}
                        {cart.etaMinutes ? ` · ~${cart.etaMinutes} min ETA` : ""}
                      </p>
                    </div>
                  )}

                  <ul className="space-y-3 mb-4">
                    {cart.items.map((item) => {
                      const isVeg = item.vegType === "veg";
                      const isEgg = item.vegType === "egg";
                      const borderColor = isVeg
                        ? "border-green-600"
                        : isEgg
                        ? "border-amber-500"
                        : "border-red-600";
                      const busy = updatingDishId === item.dishId;

                      return (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-2.5 text-sm"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {/* Veg / Egg / Non-veg indicator */}
                            <span
                              title={item.vegType}
                              className={`w-4 h-4 rounded-[3px] border-[1.5px] ${borderColor} flex items-center justify-center shrink-0`}
                            >
                              {isVeg || isEgg ? (
                                <span
                                  className={`w-2 h-2 rounded-full ${
                                    isVeg ? "bg-green-600" : "bg-amber-500"
                                  }`}
                                />
                              ) : (
                                <span
                                  className="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-b-[7px] border-b-red-600"
                                />
                              )}
                            </span>
                            <span className="font-semibold text-neutral-900 truncate">
                              {item.name}
                            </span>
                          </div>

                          <div className="flex items-center gap-2.5 shrink-0">
                            {/* Rounded - qty + stepper pill */}
                            <div className="inline-flex items-center border border-neutral-300 rounded-lg bg-white h-8 shadow-xs">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleUpdateQuantity(item.dishId, item.quantity - 1)
                                }
                                aria-label={`Decrease quantity of ${item.name}`}
                                className="w-7 h-full flex items-center justify-center text-green-600 hover:bg-green-50 rounded-l-lg font-bold text-base transition cursor-pointer disabled:opacity-40"
                              >
                                −
                              </button>
                              <span className="w-6 text-center text-xs font-bold text-neutral-900">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleUpdateQuantity(item.dishId, item.quantity + 1)
                                }
                                aria-label={`Increase quantity of ${item.name}`}
                                className="w-7 h-full flex items-center justify-center text-green-600 hover:bg-green-50 rounded-r-lg font-bold text-base transition cursor-pointer disabled:opacity-40"
                              >
                                +
                              </button>
                            </div>

                            <span className="font-semibold text-neutral-900 min-w-[44px] text-right">
                              ₹{item.lineTotal}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {/* Action pills row: + Add Items, Cooking requests, Cutlery Needed */}
                  <div className="flex flex-wrap gap-2 mb-4">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() =>
                        sendMessage(
                          cart.restaurant
                            ? `Show more safe dishes from ${cart.restaurant.name}`
                            : "Show me more dishes"
                        )
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-xs font-medium text-neutral-800 transition cursor-pointer"
                    >
                      <span>+</span>
                      <span>Add Items</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowCookingNote((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
                        cookingNote.trim()
                          ? "border-[#F25C05] bg-orange-50 text-[#D95004]"
                          : "border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800"
                      }`}
                    >
                      <svg
                        className="w-3.5 h-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                      </svg>
                      <span>Cooking requests</span>
                    </button>

                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-xs font-medium text-neutral-800 transition cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={cutleryNeeded}
                        onChange={(e) => setCutleryNeeded(e.target.checked)}
                        className="w-3.5 h-3.5 accent-[#F25C05] rounded"
                      />
                      <span>Cutlery Needed</span>
                    </label>
                  </div>

                  {showCookingNote && (
                    <div className="mb-4">
                      <input
                        type="text"
                        value={cookingNote}
                        onChange={(e) => setCookingNote(e.target.value)}
                        placeholder="e.g. Less spicy, no onions..."
                        className="w-full px-3 py-2 bg-white text-neutral-900 placeholder:text-neutral-400 border border-neutral-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-[#F25C05] focus:border-[#F25C05]"
                      />
                    </div>
                  )}

                  <div className="pt-3 border-t border-neutral-200 flex items-center justify-between text-base font-extrabold text-neutral-950 mb-4">
                    <span>Total</span>
                    <span>₹{cart.total}</span>
                  </div>

                  {cart.highValue && (
                    <div className="mb-4 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
                      Total is above ₹{cart.highValueThreshold}. A second
                      explicit confirmation will be required before placing.
                    </div>
                  )}

                  {cartError && (
                    <div className="mb-3 px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                      {cartError}
                    </div>
                  )}

                  {preview ? (
                    <div className="rounded-2xl border border-[#F25C05]/40 bg-orange-50/50 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wide text-[#F25C05]">
                          Order Preview
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setPreview(null);
                            setCartError("");
                          }}
                          className="text-xs text-neutral-500 hover:text-neutral-900 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>

                      <p className="text-xs text-neutral-700">
                        Total <strong>₹{preview.total}</strong>
                        {preview.etaMinutes ? ` · ETA ~${preview.etaMinutes} min` : ""}
                      </p>

                      <div className="px-3 py-2 rounded-xl bg-white border border-neutral-200 text-xs text-neutral-700">
                        <strong className="text-neutral-950">Check your address once:</strong>{" "}
                        {profileSummary?.address || "No delivery address saved yet."}{" "}
                        <Link href="/profile" className="text-[#F25C05] font-semibold hover:underline">
                          Edit
                        </Link>
                      </div>

                      {preview.highValue && (
                        <label className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={confirmHighValue}
                            onChange={(e) => setConfirmHighValue(e.target.checked)}
                            className="mt-0.5 accent-[#F25C05]"
                          />
                          <span>
                            This order is above ₹{preview.highValueThreshold}. I confirm placing it.
                          </span>
                        </label>
                      )}

                      <button
                        type="button"
                        disabled={placing || (preview.highValue && !confirmHighValue)}
                        onClick={handlePlaceOrder}
                        className="w-full py-2.5 rounded-xl bg-[#F25C05] hover:bg-[#D95004] disabled:bg-orange-300 text-white text-sm font-semibold transition cursor-pointer disabled:cursor-not-allowed"
                      >
                        {placing ? "Placing..." : "Confirm & Place Order"}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={previewLoading || sending}
                      onClick={handlePreviewOrder}
                      className="w-full py-2.5 rounded-xl bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-400 text-white text-sm font-semibold transition cursor-pointer"
                    >
                      {previewLoading ? "Loading preview..." : "Preview Order"}
                    </button>
                  )}
                </>
              )}

              {orderSuccess && (
                <div className="mt-4 px-3.5 py-3 rounded-xl bg-green-50 border border-green-200 text-green-900 text-xs space-y-1">
                  <p className="font-bold">
                    Order placed! · ₹{orderSuccess.total}
                  </p>
                  <p>
                    Please check your delivery address once:{" "}
                    <strong>{profileSummary?.address || "not set in Profile"}</strong>
                  </p>
                </div>
              )}
            </div>
          </aside>
        </main>
      )}
    </div>
  );
}

export default function ChatPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 text-neutral-600">
          Loading...
        </div>
      }
    >
      <ChatContent />
    </Suspense>
  );
}
