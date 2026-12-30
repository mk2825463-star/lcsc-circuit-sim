/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        mono: ['"Cascadia Mono"', 'Consolas', '"Microsoft YaHei UI"', '"Microsoft YaHei"', 'monospace'],
        sans: ['"Microsoft YaHei UI"', '"Microsoft YaHei"', '"PingFang SC"', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
      colors: {
        eda: {
          bg: '#0b0f17',
          panel: '#111827',
          panel2: '#151e2f',
          border: '#1f2937',
          accent: '#38bdf8',
          amber: '#f59e0b',
          emerald: '#10b981',
          rose: '#f43f5e',
        },
      },
    },
  },
  plugins: [],
};
