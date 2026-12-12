import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addDaysInputDate,
  calculateInclusiveDays,
  formatCurrency,
  formatDate,
  statusBadgeClass
} from "../src/utils/format.js";
import { formatApiError, resolveApiBaseUrl } from "../src/api.js";

describe("GearLoop Phase 4 — Frontend Utilities & Pricing Helpers", () => {
  it("calculates inclusive rental days accurately matching backend pricing rules", () => {
    assert.equal(calculateInclusiveDays("2026-08-10", "2026-08-10"), 1);
    assert.equal(calculateInclusiveDays("2026-08-10", "2026-08-12"), 3);
    assert.equal(calculateInclusiveDays("2026-08-30", "2026-09-02"), 4);
    assert.equal(calculateInclusiveDays("2026-08-12", "2026-08-10"), null);
    assert.equal(calculateInclusiveDays("invalid", "2026-08-10"), null);
  });

  it("formats currency, UTC dates, date arithmetic, and status badges consistently", () => {
    assert.equal(formatCurrency(1500), "₹1,500");
    assert.equal(addDaysInputDate("2026-08-30", 3), "2026-09-02");
    assert.match(formatDate("2026-08-10T00:00:00.000Z"), /10.*Aug.*2026/);
    assert.equal(statusBadgeClass("AVAILABLE"), "badge badge-green");
    assert.equal(statusBadgeClass("RENTED"), "badge badge-blue");
    assert.equal(statusBadgeClass("PENDING"), "badge badge-amber");
    assert.equal(statusBadgeClass("MAINTENANCE"), "badge badge-red");
    assert.equal(statusBadgeClass("DAMAGED"), "badge badge-red");
  });

  it("formats string errors, Zod flattened errors, and fallback messages cleanly", () => {
    assert.equal(
      formatApiError({ error: "Already reserved." }, "Fallback"),
      "Already reserved."
    );
    assert.equal(
      formatApiError(
        {
          error: {
            formErrors: ["Invalid payload"],
            fieldErrors: { dailyPrice: ["Must be positive"] }
          }
        },
        "Fallback"
      ),
      "Invalid payload · dailyPrice: Must be positive"
    );
    assert.equal(formatApiError(null, "Fallback"), "Fallback");
  });

  it("resolves API base URLs for local dev, deployed origins, and same-origin Vercel proxies", () => {
    assert.equal(resolveApiBaseUrl(undefined), "http://localhost:8000");
    assert.equal(
      resolveApiBaseUrl("https://gearloop-api.onrender.com/"),
      "https://gearloop-api.onrender.com"
    );
    assert.equal(resolveApiBaseUrl("/"), "");
    assert.equal(resolveApiBaseUrl(""), "");
    assert.equal(resolveApiBaseUrl("   "), "");
  });
});
