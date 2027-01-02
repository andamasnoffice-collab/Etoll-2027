import { createRoot } from 'react-dom/client';
import { App as CapacitorApp } from '@capacitor/app';
import App from './App.tsx';
import './index.css';

if (CapacitorApp) {
  CapacitorApp.addListener('backButton', () => {
    window.dispatchEvent(new Event('rekaptoll:back'));
  });
}

createRoot(document.getElementById('root')!).render(<App />);
