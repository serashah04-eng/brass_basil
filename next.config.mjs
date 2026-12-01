/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['imapflow', 'mailparser', 'nodemailer', 'exceljs', 'postgres'],
  env: { NEXT_PUBLIC_COMMIT: process.env.VERCEL_GIT_COMMIT_SHA || 'local' },
};
export default nextConfig;
