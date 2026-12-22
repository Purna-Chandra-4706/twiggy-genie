import { NextResponse } from "next/server";
import { CommerceError } from "./commerce";

export function handleCommerceError(err: unknown) {
  if (err instanceof CommerceError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {}),
      },
      { status: err.status }
    );
  }

  console.error("Commerce API error:", err);
  return NextResponse.json(
    { error: "Internal server error" },
    { status: 500 }
  );
}
