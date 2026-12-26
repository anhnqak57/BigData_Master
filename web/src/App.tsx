import { BrowserRouter, Route, Routes } from 'react-router'
import { AppShell } from '@/components/AppShell'
import { StateNote } from '@/components/parts'
import { ChartPage } from '@/pages/Chart'
import { Monitor } from '@/pages/Monitor'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Monitor />} />
          <Route path="chart/:symbol?" element={<ChartPage />} />
          <Route path="*" element={<StateNote>Không có trang này.</StateNote>} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
