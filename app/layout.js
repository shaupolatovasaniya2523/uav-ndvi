import './globals.css';
import SideMenu from '@/components/SideMenu';

export const metadata = {
  title: 'Интеллектуальная система управления БПЛА: лабораторный проект',
  description: 'Семь этапов интеллектуальной системы управления беспилотником, программа по блок-схеме и расчёт NDVI для полей Северо-Казахстанской области',
};

const FONTS = 'https://fonts.googleapis.com/css2?family=Golos+Text:wght@400;600;700;800&family=IBM+Plex+Mono:wght@400;600&display=swap';

export default function RootLayout({ children }) {
  return (
    <html lang="ru">
      <head>
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href={FONTS} />
      </head>
      <body>
        <div className="frame">
          <SideMenu />
          <main className="page">
            <div className="page-inner">{children}</div>
          </main>
        </div>
      </body>
    </html>
  );
}
