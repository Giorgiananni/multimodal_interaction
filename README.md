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
