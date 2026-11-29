// purpose: Pure state helpers for patient intake chip-confirmation retry limits and timeout fallback.

export function isIntakeFallbackTimedOut(input: {
  state: string;
  badge?: string | null;
}): boolean {
  return (
    input.state === "timed_out" ||
    (input.state === "delivered" && input.badge === "unconfirmed")
  );
}

export function getChipConfirmControlsState(input: {
  timedOutFallback: boolean;
  retries: number;
  maxRetries: number;
}): {
  retriesLeft: number;
  isReRecordDisabled: boolean;
  isFallbackLocked: boolean;
} {
  return {
    retriesLeft: Math.max(0, input.maxRetries - input.retries),
    isReRecordDisabled: input.retries >= input.maxRetries,
    isFallbackLocked: input.timedOutFallback,
  };
}
