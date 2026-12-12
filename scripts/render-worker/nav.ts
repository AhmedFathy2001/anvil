// next/navigation for the bundled render page (no Next router there).
export const useRouter = () => ({ push: () => {}, back: () => {}, replace: () => {}, refresh: () => {} });
export const usePathname = () => "/";
export const useSearchParams = () => new URLSearchParams();
