import type { Config } from 'tailwindcss';

export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        marca: { DEFAULT: '#6d3cf5', suave: '#efe9ff', oscuro: '#5a2de0' },
        lateral: '#121016',
        fondo: '#f4f3f7',
        linea: '#e6e3ec',
        tenue: '#6b6775',
        bot: { DEFAULT: '#6d3cf5', suave: '#efe9ff' },
        humano: { DEFAULT: '#148a50', suave: '#e3f6ec' },
        pendiente: { DEFAULT: '#b45c00', suave: '#fff0d9' },
        cerrada: { DEFAULT: '#6b6775', suave: '#eeedf1' },
        peligro: { DEFAULT: '#c9302c', suave: '#fde8e7' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['"Bricolage Grotesque"', 'Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
} satisfies Config;
