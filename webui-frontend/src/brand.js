import fullMascot from './assets/mascot.png'

// The NSH package already includes a high-DPI icon for the small brand images.
// Keep the original as a fallback for hosts without the generated icon.
export const brandIcon = document.querySelector('link[rel="apple-touch-icon"]')?.href || fullMascot
