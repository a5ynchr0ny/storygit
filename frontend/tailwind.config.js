/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        serif: [
          '"Noto Serif SC"',
          '"Source Han Serif SC"',
          '"Songti SC"',
          '"STSong"',
          'Georgia',
          'serif',
        ],
        sans: [
          '"Noto Sans SC"',
          '"PingFang SC"',
          '"Microsoft YaHei"',
          'system-ui',
          '-apple-system',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          '"Fira Code"',
          'ui-monospace',
          'SFMono-Regular',
          'monospace',
        ],
      },
      colors: {
        paper: {
          bg: '#F8F6F1',
          surface: '#FFFFFF',
          sidebar: '#F2EFE9',
          border: '#E5DFD3',
          ink: '#2A2622',
          muted: '#787066',
          accent: '#8B5A2B',
        },
        night: {
          bg: '#18191C',
          surface: '#202226',
          sidebar: '#1B1C20',
          border: '#2E3138',
          ink: '#DDD9D0',
          muted: '#8D8980',
          accent: '#C49A6C',
        },
      },
    },
  },
  plugins: [],
};
