/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        porcelain: '#FAFAF8',
        surface: '#FFFFFF',
        ink: '#202127',
        muted: '#737785',
        periwinkle: '#819CE8',
        powder: '#B8CDF7',
        icy: '#E5EEFF',
        lavenderGlow: '#EDE7FA',
        line: '#E7E9F0',
        mist: '#F0F4FF',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica', 'Arial', 'sans-serif'],
        editorial: ['"Instrument Serif"', 'Georgia', 'serif'],
      },
      boxShadow: {
        card: '0 8px 32px rgba(32, 33, 39, 0.035)',
        soft: '0 4px 16px rgba(32, 33, 39, 0.04)',
      },
      borderRadius: {
        card: '20px',
      },
    },
  },
  plugins: [],
}
