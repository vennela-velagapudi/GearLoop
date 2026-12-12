const MS_PER_DAY = 86_400_000;

export function formatCurrency(amount: number): string {
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function todayInputDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDaysInputDate(baseYmd: string, daysToAdd: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseYmd);
  if (!match) return baseYmd;
  const ms =
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) +
    daysToAdd * MS_PER_DAY;
  const next = new Date(ms);
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, "0");
  const d = String(next.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Mirrors backend inclusive UTC calendar day pricing logic.
 */
export function calculateInclusiveDays(startYmd: string, endYmd: string): number | null {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startYmd.trim());
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endYmd.trim());
  if (!startMatch || !endMatch) return null;

  const start = Date.UTC(
    Number(startMatch[1]),
    Number(startMatch[2]) - 1,
    Number(startMatch[3])
  );
  const end = Date.UTC(
    Number(endMatch[1]),
    Number(endMatch[2]) - 1,
    Number(endMatch[3])
  );

  if (end < start) return null;
  return Math.round((end - start) / MS_PER_DAY) + 1;
}

export function statusBadgeClass(status: string): string {
  switch (status.toUpperCase()) {
    case "AVAILABLE":
    case "COMPLETED":
    case "EXCELLENT":
    case "GOOD":
      return "badge badge-green";
    case "CONFIRMED":
    case "ACTIVE":
    case "RENTED":
      return "badge badge-blue";
    case "PENDING":
    case "FAIR":
      return "badge badge-amber";
    case "MAINTENANCE":
    case "DAMAGED":
    case "CANCELLED":
    case "RETIRED":
      return "badge badge-red";
    default:
      return "badge";
  }
}
