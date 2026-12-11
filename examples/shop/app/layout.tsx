export const metadata = { title: "Nightshift shop" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui", maxWidth: 560, margin: "40px auto" }}>{children}</body>
    </html>
  );
}
