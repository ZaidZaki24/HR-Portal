/** Ember design system — light SaaS shell, white bento cards, coral-orange accent. */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', "ui-sans-serif", "system-ui", "-apple-system", "sans-serif"]
      },
      colors: {
        canvas: "#F4F5F7",
        shell: "#FAFAFC",
        ember: {
          50: "#FFF4EE",
          100: "#FFE6D9",
          200: "#FFCBB1",
          300: "#FFA67D",
          400: "#FF7A45",
          500: "#FF5722",
          600: "#F04A14",
          700: "#C7390B"
        },
        // JazzWorld brand: pinkish crimson deepening into the JW mehroon.
        // Used on the employee-facing interview; the admin console keeps ember.
        jazz: {
          50: "#FFF0F4",
          100: "#FFDDE6",
          200: "#FBB6C8",
          300: "#F27C9D",
          400: "#D62B5F",
          500: "#A8143F",
          600: "#8A0027",
          700: "#6E001F"
        }
      },
      boxShadow: {
        card: "0 4px 20px -4px rgba(0, 0, 0, 0.04)",
        "card-hover": "0 14px 32px -8px rgba(15, 23, 42, 0.10)",
        shell: "0 30px 80px -24px rgba(15, 23, 42, 0.14)",
        ember: "0 14px 32px -10px rgba(255, 87, 34, 0.45)",
        jazz: "0 14px 32px -10px rgba(168, 20, 63, 0.45)",
        pop: "0 24px 48px -12px rgba(0, 0, 0, 0.35)"
      },
      borderRadius: {
        "4xl": "2rem"
      }
    }
  },
  plugins: []
};
