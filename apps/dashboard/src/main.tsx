import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import IncidentDetail from './pages/IncidentDetail';
import IncidentList from './pages/IncidentList';
import InquiryTrace from './pages/InquiryTrace';
import Evaluation from './pages/Evaluation';
import SessionView from './pages/SessionView';
import UserSearch from './pages/UserSearch';
import './styles.css';

function Shell() {
  return (
    <div className="app">
      <header className="top">
        <div className="brand">🐞 Bug Replay</div>
        <nav>
          <NavLink to="/" end>사건 목록</NavLink>
          <NavLink to="/inquiry">문의 추적</NavLink>
          <NavLink to="/users">사용자 검색</NavLink>
          <NavLink to="/eval">평가</NavLink>
          <a href="http://localhost:5180" target="_blank" rel="noreferrer">데모 앱 열기 ↗</a>
        </nav>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<IncidentList />} />
          <Route path="/incidents/:id" element={<IncidentDetail />} />
          <Route path="/eval" element={<Evaluation />} />
          <Route path="/inquiry" element={<InquiryTrace />} />
          <Route path="/users" element={<UserSearch />} />
          <Route path="/sessions/:id" element={<SessionView />} />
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
