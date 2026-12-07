# Visión IoT · Práctica 5.1

Estación web independiente para interpretar gestos con una sola mano y controlar la excavadora virtual. Usa la paleta azul marino, morado, fiusha, verde neón y turquesa de la práctica 5.3. El panel inicia en simulación local y desarmado. La integración con CONTROL se hará en una etapa posterior con el vehículo físico desconectado.

[Aplicación HTTPS en Vercel](https://practica-5-1-vision-iot.vercel.app/) · [Repositorio GitHub](https://github.com/dianag114/practica_5.1)

## Probar el panel

Sirve la carpeta `frontend/` desde la raíz del repositorio.

```sh
python3 -m http.server 5500 --bind 127.0.0.1 --directory frontend
```

Abre [localhost:5500](http://127.0.0.1:5500/). En Windows puedes usar `py` en lugar de `python3`. Con Live Server abre `frontend/index.html`. La cámara se habilita en localhost o HTTPS.

1. Pulsa **Iniciar cámara** y concede permiso. El detector carga el WASM y el modelo desde el propio sitio.
2. En **Automática**, muestra la izquierda para controlar las orugas o la derecha para la torreta y la pala. Si quieres controlar las dos funciones con cualquiera de tus manos, elige **Orugas** o **Torreta y pala** en **Función de la mano**.
3. Pulsa **Armar simulación** y muestra una palma abierta y recta. El panel guarda su ángulo de reposo y avisa cuando se confirma la postura neutra. Usa **Calibrar postura** si quieres guardar otro ángulo antes de armar.
4. Haz el gesto y vuelve a la palma abierta y recta para repetirlo. La detección se muestra junto a la cámara y la excavadora virtual reproduce el gesto estable. Si se desarma al cambiar de mano, pulsa **Armar simulación** con la nueva palma abierta y recta.
5. Cierra el puño, pulsa **DETENER** o usa **Esc** para detener. El botón y **Esc** cierran la cámara. La pérdida de seguimiento o una ambigüedad de 200 ms desarman la simulación.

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
│       └── favicon/
│           └── favicon.png
├── tests/
├── INSTRUCCIONES.txt
├── package.json
├── vercel.json
└── README.md
```

| Módulo en `frontend/assets/js/` | Responsabilidad |
| --- | --- |
| `camera.js` | Solicita cámara sin audio, sincroniza video y Canvas y libera los tracks. |
| `hand-tracker.js` | Carga Hand Landmarker en modo VIDEO y admite hasta dos detecciones. Procesa solo fotogramas nuevos y limita la inferencia a 30 FPS. |
| `gesture-engine.js` | Calcula geometría, calibración y gesto candidato, sin DOM ni llamadas de red. |
| `command-controller.js` | Filtra por tiempo, confirma una transición estable, limita duplicados y desarma ante STOP. |
| `simulator.js` | Representa por separado el movimiento de las orugas, la torreta y la pala en Canvas. |
| `api-client.js` | Valida un contrato de escritura HTTPS, autentica, aplica tiempo de espera y distingue solicitudes de respuestas. |
| `ws-client.js` | Gestiona la conexión WSS, los eventos y la reconexión limitada. |
| `config.js` | Fija recursos del modelo, umbrales y puntos de configuración de contratos. |
| `app.js` y `ui.js` | Coordinan sesiones y muestran resultados con nodos de texto. |

MediaPipe interpreta los píxeles originales. El video y el Canvas reflejan la misma imagen en pantalla, sin intercambiar las etiquetas anatómicas del detector. La cámara se procesa en el navegador.

## Gestos y umbrales

| Mano en modo Automática | Movimiento visto en el espejo | Resultado |
| --- | --- | --- |
| Izquierda | Extiende solo el índice hacia arriba | Avanzar |
| Izquierda | Extiende solo el índice hacia abajo | Retroceder |
| Izquierda | Inclina la palma abierta hacia la izquierda | Girar orugas a la izquierda |
| Izquierda | Inclina la palma abierta hacia la derecha | Girar orugas a la derecha |
| Derecha | Inclina la palma abierta hacia la izquierda | Girar torreta a la izquierda |
| Derecha | Inclina la palma abierta hacia la derecha | Girar torreta a la derecha |
| Derecha | Junta el pulgar y el índice como una pinza | Excavar |
| Derecha | Extiende solo el índice hacia arriba | Descargar |
| Cualquiera | Cierra el puño | DETENER inmediato |

Muestra una sola mano. En los modos de función manual puedes usar esa misma mano para toda la guía. El rótulo «Uninstall» del mando de referencia se interpretó como descarga de la pala en el simulador.

Los 21 landmarks por mano incluyen la muñeca (0), el pulgar (1–4), el índice (5–8), el medio (9–12), el anular (13–16) y el meñique (17–20). El vector 0→9 mide la inclinación lateral respecto del ángulo calibrado. Los ángulos de los dedos permiten reconocer la palma abierta, los puños y el índice extendido. El vector 5→8 determina hacia dónde apunta el índice. La pinza usa la distancia 4–8 dividida entre la longitud 0–9 y comprueba que la punta del índice sobresalga del nudillo.

| Sensibilidad | Inclinación mínima de palma | Tiempo de confirmación |
| --- | --- | --- |
| Muy alta (predeterminada) | 13° | 120 ms |
| Alta | 17° | 165 ms |
| Estándar | 22° | 250 ms |

La histéresis usa un umbral más bajo al volver a poner recta la palma. Dos gestos simultáneos o la pérdida de la mano activa durante 200 ms desarman el control. Los ocho movimientos son acciones del simulador. Su asociación con códigos de AWS requiere el catálogo real.

## Verificación

```sh
npm test
```

Con Node.js 20 o posterior, la suite verifica las ocho acciones locales, la prioridad de STOP, el control de ráfagas, pérdidas y ambigüedad, y los clientes REST y WSS con dobles de laboratorio. También verifica el ajuste del Canvas y la liberación de la cámara.

La prueba funcional usa Chromium con fotogramas de muestra de MediaPipe como cámara de prueba y ejecuta el modelo real del sitio. Verifica una mano visible y sus 21 puntos, la calibración al armar, los ocho movimientos y el cambio de función con la misma mano. También comprueba el movimiento visible del simulador, la pérdida de seguimiento, STOP por un puño, Escape, los permisos denegados y varios anchos de ventana. Las pruebas con cámara física, las variaciones de iluminación y la latencia real de AWS quedan pendientes.

## AWS y conexión posterior a CONTROL

Los contratos de `remoteSettings` quedan vacíos mientras falten el OpenAPI desplegado, el catálogo, el vehículo de prueba, la autenticación y una sesión WSS verificable. Los indicadores reflejan este estado. La simulación muestra el gesto y la acción local y reserva las lecturas de HTTP y WSS para respuestas y eventos reales.

Para integrar las 21 APIs existentes, verifica la base HTTPS, CORS del origen Vercel y el contrato de consulta del vehículo y del catálogo. Valida el identificador de la prueba y traduce únicamente los gestos aprobados a códigos de ese catálogo. Configura el método de escritura, codificación y decodificación de respuesta en el adaptador REST. Configura en el adaptador WSS la ruta exacta, autenticación, tipos de evento y filtro por vehículo. El diagnóstico RDS se obtiene exclusivamente a través de la API.

Para las pruebas reales mantén el hardware desconectado y abre a la vez el panel y un cliente WSS independiente, como Postman. Registra vehículo, código y, si existen en el contrato, ID y hora. Distingue el gesto, la solicitud, la aceptación HTTP y el evento. Valida el STOP remoto con su contrato propio. Ante fallo de red registra el resultado y exige rearme manual. El estado de la ejecución física requiere evidencia independiente.

Para integrar con CONTROL, reutiliza el motor puro de gestos y agrega su salida como fuente del árbitro junto al joystick. Mantén una fuente activa, desarma y aplica STOP al cambiar de fuente. La integración física requiere un watchdog independiente y una prueba autorizada.

## Despliegue en Vercel

Importa este repositorio con la raíz del proyecto en el repositorio. `vercel.json` configura un sitio estático y publica `frontend/`. En el enlace HTTPS comprueba los permisos de cámara y la carga del modelo y WASM. Conserva las claves en el servicio autorizado y revisa CORS cuando exista la conexión a AWS.

## Créditos

MediaPipe Tasks Vision **0.10.21** con WASM de la misma versión y modelo oficial Hand Landmarker float16 **revisión 1**. Bootstrap **5.3.8**, Lucide, Manrope y Space Grotesk se distribuyen con sus licencias en el proyecto. La imagen de portada se generó para esta práctica. Se reutilizó el trabajo previo de detección y pruebas del repositorio de la misma autora. [Repositorio previo](https://github.com/dianag114/practica-5-1-cv-iot) · [MediaPipe](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.21) · [Modelo oficial](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task)
