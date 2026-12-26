import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { AppShell } from '@/components/AppShell'
import { StateNote } from '@/components/parts'
import { useFeed } from '@/lib/feed'
import { Account } from '@/pages/Account'
import { Login, Register } from '@/pages/Auth'
import { ChartPage } from '@/pages/Chart'
import { History } from '@/pages/History'
import { Models } from '@/pages/Models'
import { Monitor } from '@/pages/Monitor'
import { Rules } from '@/pages/Rules'

function RequireSession() {
  const { session } = useFeed()
  const { pathname, search } = useLocation()
  // Nơi định tới đi theo state của router, không qua URL, nên không ai gài được địa chỉ chuyển hướng.
  return session ? <Outlet /> : <Navigate to="/login" replace state={{ from: pathname + search }} />
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Monitor />} />
          <Route path="chart/:symbol?" element={<ChartPage />} />
          <Route path="history" element={<History />} />
          <Route path="models" element={<Models />} />
          <Route path="login" element={<Login />} />
          <Route path="register" element={<Register />} />
          <Route element={<RequireSession />}>
            <Route path="rules" element={<Rules />} />
            <Route path="account" element={<Account />} />
          </Route>
          <Route path="*" element={<StateNote>Không có trang này.</StateNote>} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
