import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyReduceFx, ConfirmProvider, ToastProvider } from './components/ui';
import { AuthProvider } from './lib/auth';
import { applyTheme, savedTheme } from './lib/theme';
import './styles/base.css';
import './styles/theme.css';
import './styles/polish.css';

applyReduceFx();

// Menu "…" dựng bằng <details>: bấm ra ngoài hoặc nhấn Esc thì đóng lại (trình duyệt không tự làm việc này).
const closeMenus = (keep?: EventTarget | null) => {
  document.querySelectorAll<HTMLDetailsElement>('details.ce-action-menu[open]').forEach((d) => {
    if (!(keep instanceof Node && d.contains(keep))) d.removeAttribute('open');
  });
};
document.addEventListener('pointerdown', (e) => closeMenus(e.target), true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

applyTheme(savedTheme()); // màu chủ đạo: xanh mầm mặc định, đổi được trong Cài đặt
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <ConfirmProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ConfirmProvider>
    </ToastProvider>
  </StrictMode>,
);
