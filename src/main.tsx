import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { Crux } from './social/Crux'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Crux />
  </StrictMode>,
)
