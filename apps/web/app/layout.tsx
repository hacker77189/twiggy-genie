import './style.css'
import type {ReactNode} from 'react'
export const metadata={title:'Twiggy Genie · Order by chat',description:'Find a meal, check the kitchen ticket and confirm your order.'}
export const viewport={width:'device-width',initialScale:1,viewportFit:'cover',interactiveWidget:'resizes-content'}
export default function Layout({children}:{children:ReactNode}){
  return <html lang="en"><head>
    <link rel="preconnect" href="https://fonts.googleapis.com"/>
    <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous"/>
    <link id="twiggy-fonts" rel="stylesheet" media="print" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=Mukta:wght@400;500;600&display=swap"/>
  </head><body>{children}</body></html>
}
