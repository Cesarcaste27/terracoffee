/* =========================================================
   CONFIGURACIÓN — edita este archivo.
   ========================================================= */
window.APP_CONFIG = {
  appName: 'Terra Café',

  /* ---- Conexión a Supabase (base de datos en la nube) ----
     Pega aquí los datos de tu proyecto (Supabase → Project Settings → API).
     Si los dejas vacíos, la plataforma funciona en MODO DEMO: los datos se
     guardan solo en el navegador del equipo (sirve para probarla). */
  supabaseUrl: 'https://gouwbcnupeisfigcbepb.supabase.co',
  supabaseAnonKey: 'sb_publishable_u5LIT4KpP43mxTIVRucuzA_B813lRkU',

  /* ---- SOLO MODO DEMO (sin Supabase) ----
     Cuentas de prueba. En modo real cada empleado crea la suya. */
  demo: {
    password: 'demo123',
    cuentas: [
      { email: 'supervisor@demo.mx', nombre: 'Sofía (supervisora)', num: '1', rol: 'supervisor' },
      { email: 'cajero@demo.mx', nombre: 'Ana (cajera)', num: '101', rol: 'cajero' },
      { email: 'barista@demo.mx', nombre: 'Luis (barista)', num: '102', rol: 'barista' },
    ],
  },
};
