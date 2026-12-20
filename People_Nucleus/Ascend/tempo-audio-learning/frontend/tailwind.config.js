/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          black: '#0D1117',
          dark: '#131926',
          surface: '#1A2333',
          red: '#00D2FF',
          pink: '#00D2FF',
          redHover: '#00B4D8',
          pinkHover: '#00B4D8',
          pinkGlow: 'rgba(0, 210, 255, 0.4)',
          cyan: '#00D2FF',
          blue: '#0284C7',
          gray: '#94A3B8',
          light: '#F1F5F9',
        }
      },
      fontFamily: {
        heading: ['"Plus Jakarta Sans"', '"Inter"', 'sans-serif'],
        condensed: ['"Plus Jakarta Sans"', '"Inter"', 'sans-serif'],
        sans: ['"Inter"', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      }
    },
  },
  plugins: [],
}
