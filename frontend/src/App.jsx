import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Home from './pages/Home.jsx';
import Join from './pages/Join.jsx';
import Login from './pages/Login.jsx';
import AdminSpace from './pages/AdminSpace.jsx';
import CreateRoom from './pages/CreateRoom.jsx';
import Room from './pages/Room.jsx';
import SpotifyCallback from './pages/SpotifyCallback.jsx';
import ModelTesting from './pages/ModelTesting.jsx';

// Phones: / -> /join. Host (a computer): /login -> /admin -> /create -> /room/CODE (one screen).
export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/join" element={<Join />} />
        <Route path="/login" element={<Login />} />
        <Route path="/admin" element={<AdminSpace />} />
        <Route path="/create" element={<CreateRoom />} />
        <Route path="/room/:code" element={<Room />} />
        <Route path="/room/:code/*" element={<Room />} />
        <Route path="/spotify" element={<SpotifyCallback />} />
        <Route path="/model-testing" element={<ModelTesting />} />
        <Route path="/host" element={<Navigate to="/admin" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
