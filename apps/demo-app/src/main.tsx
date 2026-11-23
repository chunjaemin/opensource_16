import { initRecorder } from '@br/recorder';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles.css';

// 수집 SDK: 앱이 뜨기 전에 시작해야 첫 화면부터 기록된다
initRecorder();

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
