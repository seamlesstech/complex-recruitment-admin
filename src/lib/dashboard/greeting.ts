/**
 * Phase 5D: the Dashboard greeting follows the time of day in the UK (where the team works), not the
 * server's clock, which runs in UTC on the hosting platform. Pure so it is unit-testable.
 */
export function greetingFor(now: Date, timeZone = "Europe/London"): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(now),
  );
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}
