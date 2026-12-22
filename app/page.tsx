"use client";

import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-50 to-slate-100 p-4">
      <div className="max-w-2xl mx-auto py-12">
        <h1 className="text-4xl font-bold mb-4 text-slate-900">
          Twiggy Genie
        </h1>
        <p className="text-lg text-slate-600 mb-8">
          Order food from any AI assistant over MCP. Secure, fast, and your way.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-8">
          <Link
            href="/auth/signup"
            className="block p-4 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition text-center font-semibold"
          >
            Sign Up
          </Link>
          <Link
            href="/auth/login"
            className="block p-4 bg-slate-600 text-white rounded-lg hover:bg-slate-700 transition text-center font-semibold"
          >
            Log In
          </Link>
        </div>

        <div className="bg-white rounded-lg shadow p-6">
          <h2 className="text-xl font-semibold mb-4 text-slate-900">
            Or continue as test user
          </h2>
          <p className="text-slate-600 mb-4">
            Use the eval token endpoint to create a test account with a long-lived API token for MCP.
          </p>
          <code className="block bg-slate-50 p-3 rounded text-sm mb-4 overflow-auto">
            curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"{"}diet":"veg","allergens":[],"city":"Bengaluru","budget":500{"}"}'
          </code>
          <Link
            href="/profile"
            className="text-blue-600 hover:underline"
          >
            View your profile →
          </Link>
        </div>
      </div>
    </main>
  );
}
