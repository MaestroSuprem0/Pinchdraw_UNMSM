/* Núcleo puro, utilizado por la mesa real y por el banco compartido con Luau. */
(function(root, factory){
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MotorQuimico = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function(){
  'use strict';
  const claveDe = (a,b) => [a,b].sort().join('+');
  function crear(elementos, enlaces, mensajes){
    const porSim = new Map(elementos.map(e => [e.simbolo,e]));
    const porClave = new Map();
    for(const e of enlaces){
      if(porClave.has(e.clave)) throw new Error('Clave duplicada: ' + e.clave);
      porClave.set(e.clave,e);
    }
    function fallo(a,b){
      const ea = porSim.get(a), eb = porSim.get(b);
      if(!ea || !eb) return {ok:false,motivo:'desconocido',mensaje:'Elemento desconocido.'};
      let motivo = 'sin_datos';
      if(ea.familia === 'gas_noble' || eb.familia === 'gas_noble') motivo = 'gas_noble';
      else if(ea.tipoComp === 'cede' && eb.tipoComp === 'cede') motivo = 'dos_cationes';
      else if(ea.tipoComp === 'capta' && eb.tipoComp === 'capta') motivo = 'dos_aniones';
      return {ok:false,motivo,mensaje:mensajes[motivo]};
    }
    function combinar(a,b,na,nb){
      if(!porSim.has(a) || !porSim.has(b)) return fallo(a,b);
      const enlace = porClave.get(claveDe(a,b));
      if(!enlace) return fallo(a,b);
      if(na === undefined && nb === undefined) return {ok:true,enlace,factor:1};
      na = na ?? 0; nb = nb ?? 0;
      if(!Number.isSafeInteger(na) || !Number.isSafeInteger(nb) || na < 0 || nb < 0)
        return {ok:false,motivo:'cantidad_invalida',mensaje:'Usa cantidades enteras no negativas.'};
      let factor = 0;
      for(const [sim,piden] of Object.entries(enlace.cuantos)){
        const puestos = (sim === a ? na : 0) + (sim === b ? nb : 0);
        const f = puestos / piden;
        if(!puestos || puestos % piden || (factor && factor !== f))
          return {ok:false,motivo:'proporcion_incorrecta',mensaje:mensajes.proporcion_incorrecta};
        factor = f;
      }
      return {ok:true,enlace,factor};
    }
    return {combinar,fallo,porClave};
  }
  return {crear,claveDe};
});
