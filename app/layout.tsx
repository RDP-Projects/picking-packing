import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
export const metadata: Metadata = { title: "Ramadevi Foods picking and packing", description: "Picking and packing for Ramadevi Foods orders", icons: "/logo.jpg" };
export const viewport: Viewport = { themeColor: "#6f0535" };
export default function Layout({ children }: { children: React.ReactNode }) { return <html lang="en"><body>{children}</body></html>; }
