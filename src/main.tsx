import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// 書体: 計測器・技術文書の骨格を持つ IBM Plex（index.html で Google Fonts から読み込む。
// バイナリのフォントファイルを push できない連携ツールの制約による。docs/design-plan.md 参照）
import './index.css';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('root element not found');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
