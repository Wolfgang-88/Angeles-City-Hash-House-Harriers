// Clerk-Zugang für das Log In. Diese Datei ist online und lokal gleich:
//   www.ach3.org                    -> Live-Schlüssel (pk_live_…), echte Benutzer
//   localhost (open local web)      -> Test-Schlüssel (pk_test_…), Test-Benutzer
// Beide "Publishable keys" dürfen öffentlich sein. Den "Secret key" (sk_…) NIEMALS hier eintragen!
var CLERK_CONFIG = {
  publishableKey: /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? "pk_test_bWFnaWNhbC1hbHBhY2EtNTY5My5jbGVyay5hY2NvdW50cy5kZXYk"
    : "pk_live_Y2xlcmsuYWNoMy5vcmck"
};
