/**
 * En desarrollo, /api/* se reenvía al backend: navegador y API comparten origen,
 * así la cookie httpOnly del refresh token funciona sin CORS.
 * En producción el balanceador (ALB / CloudFront) enruta /api al backend.
 */
const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const PUBLICA = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';
const WS = PUBLICA.replace(/^http/, 'ws');
const dev = process.env.NODE_ENV !== 'production';

/**
 * Política de contenido: solo scripts, estilos y conexiones de este sitio, de la API y de Google Fonts.
 * Next.js necesita 'unsafe-inline' en scripts (para eliminarlo hay que pasar a nonces con middleware).
 */
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  `connect-src 'self' ${PUBLICA} ${WS}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_URL}/api/:path*` }];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: CSP },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ],
    }];
  },
};

export default nextConfig;
