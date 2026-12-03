# Orvendral Online

Esta carpeta contiene la versión 0.56 de **Orvendral: La primera expedición**, integrada con salas multijugador, modo PvE y PvP, tutorial animado y tres tipos de mazmorra. Las salas aceptan de dos a cuatro jugadores; cada uno juega desde su propio dispositivo con un héroe diferente.

## Cuentas en el menú principal

Elija **Crear cuenta** antes de entrar en una sala, o **Iniciar sesión** si ya tiene una cuenta. Las cuentas anteriores usan el mismo nombre y contraseña. Al crear una sala o unirse con la sesión iniciada, el servidor guarda el asiento de ese usuario. **Volver a mi sala** recupera su último asiento. En un equipo compartido, use **Cerrar sesión** antes de cambiar de jugador. Después de reiniciar el servidor o de 24 horas, vuelva a identificarse para crear o unirse a otra sala.

## Probar en una computadora

1. Extraiga el ZIP e instale Node.js 22 o posterior.
2. Abra una terminal dentro de la carpeta `orvendral-online` y ejecute `npm start`.
3. Abra `http://localhost:3000` y seleccione **Jugar en línea → Crear sala**.
4. En otro navegador o dispositivo, abra la misma dirección, escriba el código de sala y elija otro héroe. El anfitrión puede iniciar cuando hayan entrado al menos dos jugadores.
5. Para probar en otro dispositivo conectado a la misma Wi-Fi, use `http://IP-DE-LA-COMPUTADORA:3000`. La red debe permitir conexiones entre esos dispositivos.

## Opciones de sala

- **Autoconstrucción:** el mapa se va generando durante la expedición.
- **Niebla de Guerra:** cada jugador ve las zonas que ha descubierto. El servidor conserva oculto el resto del mapa.
- **Todo Visible:** comienza con el mapa preparado y revelado.
- **Clásica, Mazmorra viva o Avanzada:** ajusta las reglas de las criaturas. Mazmorra viva solo está disponible en PvE.

La interfaz muestra el botón **Ver tutorial animado** en la pantalla de preparación y en la guía. En una sala, los turnos se sincronizan automáticamente. La niebla de guerra conserva una vista distinta para cada asiento y el modo PvP oculta los inventarios rivales.

## Publicar para jugar por Internet

El dominio `thelastrain.jimdofree.com` puede mostrar el juego, pero Jimdo no ejecuta el servidor multijugador. Primero publique esta carpeta en un servicio de alojamiento que ejecute Node.js 22 o posterior:

1. Suba el **contenido** de `orvendral-online` a un repositorio de GitHub.
2. En un alojamiento compatible, conecte ese repositorio e indique `npm start` como comando de inicio.
3. Configure un volumen persistente para las salas y establezca `ORVENDRAL_DATA_DIR` con la ruta de ese volumen. Si el alojamiento elimina `./partidas` al reiniciar o desplegar, se pierden las salas guardadas.
4. Mantenga una sola instancia del servidor y permita que el alojamiento gestione HTTPS. `/health` devuelve el estado del servicio.
5. Abra la URL HTTPS pública del servidor y compruebe que carga el juego.

## Insertarlo en Jimdo

1. Abra `Jimdo_Widget.html` como texto y reemplace las dos apariciones de `https://SU-SERVIDOR.example` por la URL HTTPS pública del servidor, sin barra final.
2. En Jimdo Creator, edite la página y añada un módulo **Widget/HTML**.
3. Pegue el contenido de `Jimdo_Widget.html` y publique los cambios.
4. Pruebe la página pública y la opción para abrir el juego a pantalla completa.

El servidor permite que el navegador lo inserte desde `https://thelastrain.jimdofree.com`.

## Compartir o retomar una partida

Comparta el código de sala o use **Copiar invitación**. Para reconectar, use el mismo código desde el mismo navegador y perfil con el que ocupó el asiento. Algunos navegadores separan el almacenamiento del widget y el del sitio abierto directamente; si no reconoce el asiento desde el widget, abra el juego en una pestaña nueva. Si un jugador pierde la conexión, la partida espera a que vuelva; en esta versión no se puede mover su asiento a otro dispositivo ni reemplazarlo por IA.

## 2 contra 2

Seleccione **2 contra 2** en el segundo paso de la partida local o en el menú de creación de salas. En línea se necesitan cuatro personas. Los puestos 1 y 3 integran el equipo A y los puestos 2 y 4, el B. Cada héroe deposita los núcleos en su propia base. Los dos compañeros suman sus núcleos y sus torres destruidas: gana la primera pareja con tres núcleos o dos torres enemigas destruidas.El mismo navegador recupera automáticamente el último asiento mientras conserve su acceso. Para volver desde otro dispositivo, entre una vez en su sala, abra el botón **Sala** y elija **Guardar mi asiento con una cuenta**. Elija un nombre de usuario y una contraseña de al menos ocho caracteres. Después puede usar **Jugar en línea → Iniciar sesión y volver a mi sala**. Cada cuenta recupera el último asiento que vinculó. En dispositivos compartidos use **Salir de la sala en este dispositivo** después de vincular su cuenta.

El alojamiento debe servir el juego por HTTPS y conservar todo el directorio `ORVENDRAL_DATA_DIR`, incluidas las cuentas y las partidas, entre despliegues.
