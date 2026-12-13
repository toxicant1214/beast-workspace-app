import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { startDayTint, startLoadingWatcher, startMotion } from './components/ui/Delight'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

startDayTint()
startLoadingWatcher()
startMotion()
