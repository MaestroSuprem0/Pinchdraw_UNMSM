/*
 * El orden y el índice del catálogo.
 *
 * COTIDIANAS: las 30 que se ven primero, de la más simple a la más compleja.
 * Son sustancias que un niño puede haber visto, bebido o tocado. Un texto es el
 * `id` de una ficha básica (const DB, en index.html); un número es el `numero`
 * de una ficha de molecules_250.js.
 *
 * GRUPOS: el índice. Cada familia (`tipo_es`) de molecules_250.js está en uno y
 * sólo en uno; test/navegador_catalogo.py falla si aparece una familia sin grupo.
 */
(function (d) {
  if (typeof module !== 'undefined' && module.exports) module.exports = d;
  else window.PINCHDRAW_CATALOGO = d;
})({
  cotidianas: [
    'agua', 'oxigeno', 'hidrogeno', 'nitrogeno', 'co2', 'monoxido_carbono', 'ozono', 'agua_oxigenada',
    'metano', 'propano', 'butano', 'eteno', 'amoniaco',
    'cloruro_sodio', 'cloruro_hidrogeno', 'hidroxido_sodio', 'bicarbonato_sodio', 'hipoclorito_sodio', 'carbonato_calcio',
    238, 236, 243, 112, 113, 110,
    'urea', 'glucosa', 'sacarosa', 172, 171
  ],
  grupos: [
    { id: 'cotidianas', emoji: '🏠', nombre: 'De todos los días' },
    { id: 'basicas', emoji: '✏️', nombre: 'Otras básicas' },
    { id: 'farmacos', emoji: '💊', nombre: 'Medicinas', tipos: ['Fármaco o residuo farmacéutico'] },
    { id: 'acidos', emoji: '🍋', nombre: 'Ácidos y ligandos', tipos: ['Ácido orgánico pequeño', 'Ligando quelante', 'Ligando aromático', 'Ligando redox'] },
    { id: 'colorantes', emoji: '🎨', nombre: 'Colorantes', tipos: ['Colorante'] },
    { id: 'disolventes', emoji: '🧴', nombre: 'Disolventes', tipos: ['Disolvente'] },
    { id: 'insecticidas', emoji: '🐛', nombre: 'Insecticidas', tipos: ['Insecticida'] },
    { id: 'herbicidas', emoji: '🌿', nombre: 'Herbicidas', tipos: ['Herbicida', 'Metabolito de herbicida'] },
    { id: 'fungicidas', emoji: '🍄', nombre: 'Fungicidas', tipos: ['Fungicida'] },
    { id: 'volatiles', emoji: '💨', nombre: 'Compuestos volátiles (COV)', tipos: ['Compuesto orgánico volátil'] },
    { id: 'hap', emoji: '🔥', nombre: 'Del humo (HAP)', tipos: ['Hidrocarburo aromático policíclico'] },
    { id: 'pfas', emoji: '♾️', nombre: 'Químicos eternos (PFAS)', tipos: ['Sustancia perfluoroalquilada (PFAS)'] },
    { id: 'contaminantes', emoji: '🏭', nombre: 'Otros contaminantes', tipos: ['Contaminante orgánico persistente', 'Contaminante industrial', 'Disruptor endocrino', 'Contaminante de higiene personal', 'Contaminante emergente'] },
    { id: 'elementos', emoji: '⚛️', nombre: 'Elementos' }
  ]
});
