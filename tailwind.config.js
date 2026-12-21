/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class', // Enable class-based dark mode
  content: [
    './src/**/*.{html,ts}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans Arabic"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"IBM Plex Sans Arabic"', 'Inter', 'system-ui', 'sans-serif'],
        serif: ['Amiri', '"Scheherazade New"', 'Georgia', 'serif'],
      },
      colors: {
        // Extracted directly from public/karamawy-logo.png
        // Navy letters: #1B2E4B | Smile orange accent: #F86D0B
        brand: {
          50: '#EEF2F7',
          100: '#DAE2EE',
          200: '#B5C5DC',
          300: '#849EC0',
          400: '#5373A0',
          500: '#324A6E',
          600: '#253855',
          700: '#1B2E4B',
          800: '#132238',
          900: '#0C1829',
          950: '#070F1B',
        },
        accent: {
          50: '#FFF4EB',
          100: '#FFE5D1',
          200: '#FFC79E',
          300: '#FFA05C',
          400: '#FC822A',
          500: '#F86D0B',
          600: '#DC5B00',
          700: '#B54800',
          800: '#8C3800',
          900: '#6B2B00',
        },
        surface: {
          light: '#FFFFFF',
          muted: '#F6F8FB',
          dark: '#0A1220',
          cardDark: '#111B2E',
        },
      },
      borderRadius: {
        card: '1rem',
        control: '0.75rem',
      },
      boxShadow: {
        card: '0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.04)',
        'card-hover': '0 4px 12px rgba(15, 23, 42, 0.06), 0 12px 28px rgba(15, 23, 42, 0.08)',
      },
      animation: {
        'fade-in': 'fadeIn 0.25s ease-out',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
    }
  },
  plugins: [],
}
