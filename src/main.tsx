import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {registerAppShell} from './lib/pwa';

createRoot(document.getElementById('root')!).render(<App />);
registerAppShell();
