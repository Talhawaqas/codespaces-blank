// src/lib/branding/inayaManifest.js -- the same content as public/business.webmanifest, as a module so server routes have it
// on serverless hosts (where public/ is not in the function bundle). test-ui/workspaceManifest.test.js keeps the two equal.
export const INAYA_MANIFEST = {
  "id": "/business",
  "name": "Inaya Business OS",
  "short_name": "Inaya OS",
  "description": "Run your whole business on one connected system: point of sale, inventory, finance, HR and documents.",
  "start_url": "/business?source=pwa",
  "scope": "/business",
  "display": "standalone",
  "orientation": "any",
  "background_color": "#0f141a",
  "theme_color": "#0f141a",
  "categories": [
    "business",
    "productivity",
    "finance"
  ],
  "icons": [
    {
      "src": "/pwa/business-192.png",
      "sizes": "192x192",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/pwa/business-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "any"
    },
    {
      "src": "/pwa/business-maskable-192.png",
      "sizes": "192x192",
      "type": "image/png",
      "purpose": "maskable"
    },
    {
      "src": "/pwa/business-maskable-512.png",
      "sizes": "512x512",
      "type": "image/png",
      "purpose": "maskable"
    }
  ],
  "shortcuts": [
    {
      "name": "Point of sale",
      "url": "/business?view=pos",
      "icons": [
        {
          "src": "/pwa/business-192.png",
          "sizes": "192x192"
        }
      ]
    },
    {
      "name": "Offline till",
      "url": "/business/pos-offline",
      "icons": [
        {
          "src": "/pwa/business-192.png",
          "sizes": "192x192"
        }
      ]
    },
    {
      "name": "Inventory",
      "url": "/business?view=inventory",
      "icons": [
        {
          "src": "/pwa/business-192.png",
          "sizes": "192x192"
        }
      ]
    }
  ]
};
