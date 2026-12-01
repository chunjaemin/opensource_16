import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import IncidentDetail from './pages/IncidentDetail';
import IncidentList from './pages/IncidentList';
import InquiryTrace from './pages/InquiryTrace';
import Evaluation from './pages/Evaluation';
import SessionView from './pages/SessionView';
import UserSearch from './pages/UserSearch';
import './styles.css';

function Shell() {
  const { pathname } = useLocation();
  const isIncidentPage = pathname.startsWith('/incidents/') || pathname.startsWith('/sessions/');
  return (
    <div className="app">
      <header className="top">
        <div className="top-inner">
          <Link className="brand" to="/"><img src="/media/bug-replay.svg" width="32" height="32" alt="" />Bug Replay</Link>
          <nav aria-label="대시보드 메뉴">
            <NavLink to="/" end className={isIncidentPage ? 'section-active' : undefined}>사건</NavLink>
            <NavLink to="/inquiry">고객 문의</NavLink>
            <NavLink to="/users">사용자 검색</NavLink>
            <NavLink to="/eval">평가</NavLink>
          </nav>
          <a className="demo-link" href="http://localhost:5180" target="_blank" rel="noreferrer">DemoShop ↗</a>
        </div>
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
