# Visión IoT · Práctica 5.1

Estación web independiente para interpretar gestos de ambas manos y controlar la excavadora virtual. Usa la paleta azul marino, morado, fiusha, verde neón y turquesa de la práctica 5.3. El panel inicia en simulación local y desarmado. La integración con CONTROL se hará en una etapa posterior con el vehículo físico desconectado.

[Aplicación HTTPS en Vercel](https://practica-5-1-vision-iot.vercel.app/) · [Repositorio GitHub](https://github.com/dianag114/practica_5.1)

## Probar el panel

Sirve la carpeta `frontend/` desde la raíz del repositorio.

```sh
python3 -m http.server 5500 --bind 127.0.0.1 --directory frontend
```

Abre [localhost:5500](http://127.0.0.1:5500/). En Windows puedes usar `py` en lugar de `python3`. Con Live Server abre `frontend/index.html`. La cámara se habilita en localhost o HTTPS.

1. Pulsa **Iniciar cámara** y concede permiso. El detector carga el WASM y el modelo desde el propio sitio.
2. Muestra ambas manos. La mano izquierda se dibuja en fiusha y la derecha en turquesa. Usa **Guía de encuadre** si necesitas colocar las manos.
3. Pulsa **Calibrar postura** y mantén durante la cuenta atrás la palma izquierda recta y el puño derecho dentro del encuadre.
4. Pulsa **Armar simulación**, mantén la postura neutra hasta su confirmación y haz un gesto estable. Revisa **Lecturas del comando** y la consola.
5. Puedes detener con ambos puños, el botón **DETENER** o **Esc**. El botón y **Esc** cierran la cámara. Una pérdida de seguimiento o un gesto ambiguo de 200 ms desarma la simulación. Tras detener, vuelve a la postura neutra y arma explícitamente.

## Carpetas y flujo

```text
practica-5-1-cv-iot/
├── frontend/
│   ├── index.html
│   └── assets/
│       ├── css/          Estilos del panel y Bootstrap
│       ├── js/           Módulos ES y biblioteca de iconos
│       ├── images/       Imagen de portada
│       ├── fonts/        Tipografías
│       ├── licenses/     Licencias de fuentes y bibliotecas
│       ├── vendor/       MediaPipe, WASM, modelo oficial y licencia
│       └── favicon.png
├── tests/
├── INSTRUCCIONES.txt
├── package.json
├── vercel.json
└── README.md
```

| Módulo en `frontend/assets/js/` | Responsabilidad |
| --- | --- |
| `camera.js` | Solicita cámara sin audio, sincroniza video y Canvas y libera los tracks. |
| `hand-tracker.js` | Carga Hand Landmarker en modo VIDEO con dos manos. Procesa solo fotogramas nuevos y limita la inferencia a 24 FPS. |
| `gesture-engine.js` | Calcula geometría, calibración y gesto candidato, sin DOM ni llamadas de red. |
| `command-controller.js` | Filtra por tiempo, confirma una transición estable, limita duplicados y desarma ante STOP. |
| `api-client.js` | Valida un contrato de escritura HTTPS, autentica, aplica tiempo de espera y distingue solicitudes de respuestas. |
| `ws-client.js` | Gestiona la conexión WSS, los eventos y la reconexión limitada. |
| `config.js` | Fija recursos del modelo, umbrales y puntos de configuración de contratos. |
| `app.js` y `ui.js` | Coordinan sesiones y muestran resultados con nodos de texto. |

MediaPipe interpreta los píxeles originales. El video y el Canvas reflejan la misma imagen en pantalla, sin intercambiar las etiquetas anatómicas del detector. La cámara se procesa en el navegador.

## Gestos y umbrales

| Mano | Postura | Resultado en simulación |
| --- | --- | --- |
| Izquierda | Palma inclinada a izquierda o derecha, puño derecho | IZQUIERDA / DERECHA según la vista en espejo |
| Izquierda | Palma inclinada en profundidad, puño derecho | ADELANTE / ATRÁS |
| Derecha | Pinza pulgar–índice y palma izquierda neutra | PINZA |
| Derecha | Índice extendido y palma izquierda neutra | ÍNDICE |
| Derecha | Palma abierta y palma izquierda neutra | PALMA |
| Ambas | Dos puños | DETENER inmediato |
| Ambas | Inclinación izquierda y mecanismo derecho, o diagonal sin eje claro | Ambigüedad |

Los 21 landmarks por mano incluyen la muñeca (0), el pulgar (1–4), el índice (5–8), el medio (9–12), el anular (13–16) y el meñique (17–20). Para la inclinación se compara el vector 0→9 con la postura calibrada. Los dedos se clasifican con dos ángulos articulares y alcance relativo. La pinza usa el cociente entre la distancia 4–8 y la longitud de palma 0–9.

La zona muerta y la histéresis usan 22° de entrada y 13° de salida. La pinza entra a 0.25 y se mantiene hasta 0.35. El controlador exige 250 ms de estabilidad y aplica 200 ms para pérdida, ambigüedad o video congelado. Los símbolos de esta tabla son del simulador. Los códigos de AWS deben venir del catálogo real.

## Verificación

```sh
npm test
```

Con Node.js 20 o posterior, la suite verifica las siete acciones locales, la prioridad de STOP, el control de ráfagas, pérdidas y ambigüedad, y los clientes REST y WSS con dobles de laboratorio. También verifica el ajuste del Canvas y la liberación de la cámara.

La prueba funcional usa Chromium con fotogramas de muestra de MediaPipe como cámara de prueba y ejecuta el modelo real del sitio. Verifica ambas manos y los 21 puntos, el espejo, la calibración, el gesto de índice, STOP por dos puños, Escape, los permisos denegados y varios anchos de ventana. Las pruebas con cámara física, las variaciones de iluminación y la latencia real de AWS quedan pendientes.

## AWS y conexión posterior a CONTROL

Los contratos de `remoteSettings` quedan vacíos mientras falten el OpenAPI desplegado, el catálogo, el vehículo de prueba, la autenticación y una sesión WSS verificable. Los indicadores reflejan este estado. La simulación muestra el gesto y la acción local y reserva las lecturas de HTTP y WSS para respuestas y eventos reales.

Para integrar las 21 APIs existentes, verifica la base HTTPS, CORS del origen Vercel y el contrato de consulta del vehículo y del catálogo. Valida el identificador de la prueba y traduce únicamente los gestos aprobados a códigos de ese catálogo. Configura el método de escritura, codificación y decodificación de respuesta en el adaptador REST. Configura en el adaptador WSS la ruta exacta, autenticación, tipos de evento y filtro por vehículo. El diagnóstico RDS se obtiene exclusivamente a través de la API.

Para las pruebas reales mantén el hardware desconectado y abre a la vez el panel y un cliente WSS independiente, como Postman. Registra vehículo, código y, si existen en el contrato, ID y hora. Distingue el gesto, la solicitud, la aceptación HTTP y el evento. Valida el STOP remoto con su contrato propio. Ante fallo de red registra el resultado y exige rearme manual. El estado de la ejecución física requiere evidencia independiente.

Para integrar con CONTROL, reutiliza el motor puro de gestos y agrega su salida como fuente del árbitro junto al joystick. Mantén una fuente activa, desarma y aplica STOP al cambiar de fuente. La integración física requiere un watchdog independiente y una prueba autorizada.

## Despliegue en Vercel

Importa este repositorio con la raíz del proyecto en el repositorio. `vercel.json` configura un sitio estático y publica `frontend/`. En el enlace HTTPS comprueba los permisos de cámara y la carga del modelo y WASM. Conserva las claves en el servicio autorizado y revisa CORS cuando exista la conexión a AWS.

## Créditos

MediaPipe Tasks Vision **0.10.21** con WASM de la misma versión y modelo oficial Hand Landmarker float16 **revisión 1**. Bootstrap **5.3.8**, Lucide, Manrope y Space Grotesk se distribuyen con sus licencias en el proyecto. La imagen de portada se generó para esta práctica. Se reutilizó el trabajo previo de detección y pruebas del repositorio de la misma autora. [Repositorio previo](https://github.com/dianag114/practica-5-1-cv-iot) · [MediaPipe](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.21) · [Modelo oficial](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task)
