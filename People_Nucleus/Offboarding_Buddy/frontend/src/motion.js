// Shared motion language — every stage uses these so entrances feel like one system.

export const EASE_OUT = [0.16, 1, 0.3, 1];

export const SPRING = { type: "spring", stiffness: 380, damping: 30 };
export const SPRING_SOFT = { type: "spring", stiffness: 260, damping: 22 };
export const SPRING_BOUNCY = { type: "spring", stiffness: 480, damping: 18 };

// AI speaks from the left, the employee answers from the right — the alternating
// rhythm is what makes the thread read as a conversation.
export const aiBubbleVariants = {
  hidden: { opacity: 0, x: -40 },
  visible: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -20 }
};

export const employeeBubbleVariants = {
  hidden: { opacity: 0, x: 40 },
  visible: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: 20 }
};

export function bubbleVariantsFor(role) {
  return role === "employee" ? employeeBubbleVariants : aiBubbleVariants;
}
