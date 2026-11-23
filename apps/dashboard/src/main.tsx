import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import IncidentDetail from './pages/IncidentDetail';
import IncidentList from './pages/IncidentList';
import Evaluation from './pages/Evaluation';
import './styles.css';

function Shell() {
  return (
    <div className="app">
      <header className="top">
        <div className="brand">🐞 Bug Replay</div>
        <nav>
          <NavLink to="/" end>사건 목록</NavLink>
          <NavLink to="/eval">평가</NavLink>
          <a href="http://localhost:5180" target="_blank" rel="noreferrer">데모 앱 열기 ↗</a>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<IncidentList />} />
          <Route path="/incidents/:id" element={<IncidentDetail />} />
          <Route path="/eval" element={<Evaluation />} />
        </Routes>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Shell />
  </BrowserRouter>,
);
