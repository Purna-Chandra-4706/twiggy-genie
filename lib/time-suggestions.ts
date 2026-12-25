/**
 * lib/time-suggestions.ts
 *
 * Returns time-of-day food suggestion chips using IST (UTC+05:30).
 */

export type MealPeriod = "morning" | "lunch" | "evening" | "dinner";

export interface TimeSuggestions {
  period: MealPeriod;
  label: string;
  chips: string[];
}

export const DEFAULT_TIME_SUGGESTIONS: TimeSuggestions = {
  period: "dinner",
  label: "Popular picks",
  chips: [
    "Spicy veg under ₹300",
    "Biryani in 30 minutes",
    "Jain dinner",
    "No-peanut snacks",
  ],
};

export function getIstHour(date: Date = new Date()): number {
  const istMinutes = (date.getUTCHours() * 60 + date.getUTCMinutes() + 330) % 1440;
  return Math.floor(istMinutes / 60);
}

export function getTimeOfDaySuggestions(date: Date = new Date()): TimeSuggestions {
  const hour = getIstHour(date);

  if (hour >= 5 && hour < 12) {
    return {
      period: "morning",
      label: "Morning picks (IST)",
      chips: [
        "Light veg breakfast under ₹200",
        "Dosa in 30 minutes",
        "Healthy breakfast under ₹250",
        "No-peanut morning snacks",
      ],
    };
  }

  if (hour >= 12 && hour < 16) {
    return {
      period: "lunch",
      label: "Lunch picks (IST)",
      chips: [
        "Quick veg lunch under ₹300",
        "Biryani in 30 minutes",
        "Jain lunch",
        "No-peanut office lunch",
      ],
    };
  }

  if (hour >= 16 && hour < 19) {
    return {
      period: "evening",
      label: "Evening picks (IST)",
      chips: [
        "Spicy evening snacks under ₹200",
        "Chaat in 25 minutes",
        "No-peanut snacks",
        "Jain evening bites",
      ],
    };
  }

  return {
    period: "dinner",
    label: "Dinner picks (IST)",
    chips: [
      "Spicy veg under ₹300",
      "Biryani in 30 minutes",
      "Jain dinner",
      "No-peanut snacks",
    ],
  };
}
