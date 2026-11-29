// Arranque da app: router → Auth0 → App.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App.jsx';
import { FornecedorAuth0 } from './autenticacao/FornecedorAuth0.jsx';
import './estilo/base.css';

createRoot(document.getElementById('raiz')).render(
  <StrictMode>
    <BrowserRouter>
      <FornecedorAuth0>
        <App />
      </FornecedorAuth0>
    </BrowserRouter>
  </StrictMode>,
);
