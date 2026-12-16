/** @type {import('tailwindcss').Config} */
// 颜色真源在 src/styles/sb-tokens.css（CSS 变量 RGB 三元组），此处只引用，
// 改色只改令牌文件。primary = logo 蓝（600 #1D6FB8，白字 AA）。
const token = (name) => `rgb(var(--sb-${name}) / <alpha-value>)`;
const scale = (name, steps) =>
  Object.fromEntries(steps.map((s) => [s, token(`${name}-${s}`)]));

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: scale('primary', [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]),
        success: scale('success', [50, 100, 200, 500, 600, 700, 800]),
        warning: scale('warning', [50, 100, 200, 500, 600, 700, 800]),
        danger: scale('danger', [50, 100, 200, 500, 600, 700, 800]),
      },
      backgroundImage: {
        'brand-gradient': 'var(--sb-brand-gradient)',
      },
      boxShadow: {
        'card': 'var(--sb-card-shadow)',
      }
    },
  },
  plugins: [],
}
