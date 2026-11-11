# multimodal_interaction

## to make the frontend with vibration work:
- install Mosquitto https://mosquitto.org/download/
- connect the laptop and the m5core2 device on the same wifi (personal hotspot works best) -> if necessary change wifi name and password, change lapotop ip on the arduino script and upload it again on the m5core2 
- in the frontend folder (download and unzip the folder): npm install then npm run dev
- Open http://localhost:5173 in the browser.

### possible problems resolution:
- disable laptop firewall (temporarely)
- Allow port 1883 in the firewall (admin prompt):
netsh advfirewall firewall add rule name="Mosquitto MQTT" dir=in action=allow protocol=TCP localport=1883 profile=any

## to make the frontend with sound (Arduino Uno + DFPlayer Mini) work:
- wire the DFPlayer as in `dfplayer_example.ino` (DFPlayer TX -> pin 10, RX -> pin 11), mp3 files on the SD card as 0001.mp3, 0002.mp3, ...
- upload `dfplayer_serial.ino` to the Uno (needs the DFRobotDFPlayerMini library) and keep it plugged into the laptop via USB
- close the Arduino Serial Monitor (only one program can use the COM port)
- `npm run dev` in `frontend/` also starts the MQTT <-> serial bridge (`frontend/serial-bridge.js`); it finds the Uno automatically, or set `SERIAL_PORT=COM5`
- the sound buttons are on http://localhost:5173/remote.html and turn on when the Uno reports "ready"
- while the user draws on the remote view, the track picked in "While drawing" loops; it stops 250 ms after the pen lifts (so lifting between letters doesn't stutter). If the page dies mid-stroke the Uno stops by itself after 1.5 s without a heartbeat
- you can test the sketch alone in the Serial Monitor (9600 baud, Newline): `play 1`, `loop 1`, `stop`, `vol 15` (a `loop` stops after 1.5 s unless you keep typing `alive`)
- needs Node 20.19+ (Vite 8). If the Mosquitto Windows service is running it blocks port 1883: stop it (`Stop-Service mosquitto` as admin)
