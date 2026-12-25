"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import ProfileMenu from "../components/ProfileMenu";

interface Token {
  id: string;
  expiresAt: string;
  createdAt: string;
}

export default function McpAccessPage() {
  const router = useRouter();
  const [authReady, setAuthReady] = useState(false);
  const [mcpUrl, setMcpUrl] = useState("/mcp");
  const [tokens, setTokens] = useState<Token[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [newToken, setNewToken] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);

  const loadTokens = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/tokens", { cache: "no-store" });
      if (res.status === 401) {
        router.push("/auth/login");
        return;
      }
      if (!res.ok) {
        setError("Could not load active tokens.");
        return;
      }
      const data = await res.json();
      setTokens(Array.isArray(data) ? data : []);
      setAuthReady(true);
    } catch {
      setError("Could not load active tokens.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setMcpUrl(`${window.location.origin}/mcp`);
    }
    loadTokens();
  }, [loadTokens]);

  async function handleCreateToken() {
    setCreating(true);
    setError("");
    setNewToken(null);
    setCopiedToken(false);
    try {
      const res = await fetch("/api/tokens", { method: "POST" });
      if (res.status === 401) {
        router.push("/auth/login");
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not create token.");
        return;
      }
      setNewToken(data.token);
      await loadTokens();
    } catch {
      setError("Could not create token. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  async function handleRevokeToken(tokenId: string) {
    setRevokingId(tokenId);
    setError("");
    try {
      const res = await fetch(`/api/tokens/${encodeURIComponent(tokenId)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not revoke token.");
        return;
      }
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
      if (newToken) setNewToken(null);
    } catch {
      setError("Could not revoke token.");
    } finally {
      setRevokingId(null);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
  }

  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 text-neutral-900">
      <header className="w-full bg-[#F25C05]">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-20 flex items-center justify-between">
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
            <span className="text-2xl font-extrabold tracking-tight">
              Twiggy Genie
            </span>
          </Link>

          <ProfileMenu onLogout={handleLogout} />
        </div>
      </header>

      {loading ? (
        <main className="flex-1 flex items-center justify-center p-8 text-neutral-600">
          Loading MCP access...
        </main>
      ) : !authReady ? null : (
        <main className="flex-1 max-w-3xl w-full mx-auto px-5 sm:px-8 py-10 space-y-6">
          <div>
            <h1 className="text-3xl font-bold text-neutral-950">MCP Access</h1>
            <p className="text-sm text-neutral-600 mt-1">
              Connect Claude Desktop, Cursor, or MCP Inspector to your Twiggy Genie account.
            </p>
          </div>

          {/* Endpoint URL & quick connection steps */}
          <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
            <div>
              <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-1.5">
                Remote MCP URL (Streamable HTTP)
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3.5 py-2.5 rounded-xl bg-neutral-100 text-neutral-900 text-xs sm:text-sm font-mono break-all">
                  {mcpUrl}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(mcpUrl);
                    setCopiedUrl(true);
                    setTimeout(() => setCopiedUrl(false), 2000);
                  }}
                  className="px-3.5 py-2.5 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-50 text-xs font-semibold text-neutral-800 cursor-pointer shrink-0"
                >
                  {copiedUrl ? "Copied" : "Copy"}
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-neutral-100">
              <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide mb-2">
                How to connect
              </p>
              <ol className="list-decimal list-inside space-y-1.5 text-sm text-neutral-700">
                <li>Create a personal Bearer token below and copy it immediately.</li>
                <li>
                  Set transport type to <strong>Streamable HTTP</strong> and paste the URL above.
                </li>
                <li>
                  Add header <code className="px-1.5 py-0.5 rounded bg-neutral-100 text-xs">Authorization: Bearer &lt;your-token&gt;</code>.
                </li>
                <li>
                  Connect and use the 8 tools (<code className="text-xs">search_restaurants</code>, <code className="text-xs">get_menu</code>, <code className="text-xs">add_to_cart</code>, <code className="text-xs">view_cart</code>, <code className="text-xs">preview_order</code>, <code className="text-xs">place_order</code>, <code className="text-xs">track_order</code>, <code className="text-xs">cancel_order</code>).
                </li>
              </ol>
            </div>
          </section>

          {/* Token create / list / revoke */}
          <section className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-neutral-950">Personal Tokens</h2>
              <button
                type="button"
                disabled={creating}
                onClick={handleCreateToken}
                className="px-4 py-2 rounded-xl bg-[#F25C05] hover:bg-[#D95004] disabled:bg-orange-300 text-white text-sm font-semibold transition cursor-pointer"
              >
                {creating ? "Creating..." : "Create token"}
              </button>
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded-xl text-sm">
                {error}
              </div>
            )}

            {newToken && (
              <div className="bg-green-50 border border-green-200 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-green-800">
                    New token (copy now — shown only once):
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(newToken);
                      setCopiedToken(true);
                      setTimeout(() => setCopiedToken(false), 2000);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-green-200 hover:bg-green-300 text-green-900 text-xs font-semibold cursor-pointer"
                  >
                    {copiedToken ? "Copied" : "Copy"}
                  </button>
                </div>
                <code className="block break-all text-xs text-green-900 font-mono bg-green-100 p-2.5 rounded-lg">
                  {newToken}
                </code>
              </div>
            )}

            {tokens.length === 0 ? (
              <p className="text-sm text-neutral-500">No active tokens yet.</p>
            ) : (
              <ul className="space-y-2">
                {tokens.map((t) => (
                  <li
                    key={t.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-neutral-50 border border-neutral-200"
                  >
                    <div className="text-xs text-neutral-700">
                      <p className="font-semibold">
                        Created: {new Date(t.createdAt).toLocaleDateString()}
                      </p>
                      <p className="text-neutral-500">
                        Expires: {new Date(t.expiresAt).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={revokingId === t.id}
                      onClick={() => handleRevokeToken(t.id)}
                      className="px-3 py-1.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-100 transition cursor-pointer disabled:opacity-50"
                    >
                      {revokingId === t.id ? "Revoking..." : "Revoke"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="text-center">
            <Link href="/chat" className="text-[#F25C05] hover:underline font-medium text-sm">
              ← Back to chat
            </Link>
          </div>
        </main>
      )}
    </div>
  );
}
