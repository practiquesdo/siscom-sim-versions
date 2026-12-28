# SISCOM Sim · versions

Aquí hi ha el simulador **compilat i xifrat** perquè el programa d'escriptori s'actualitzi sol. Per obrir-lo cal la contrasenya: el programa la demana la primera vegada i la recorda.

## Instal·lar el programa

- **Mac amb xip d'Apple (M1, M2, M3, M4…):** [SISCOM-Sim-Mac-arm64.zip](https://github.com/practiquesdo/siscom-sim-versions/releases/download/programa/SISCOM-Sim-Mac-arm64.zip)
- **Mac amb Intel:** [SISCOM-Sim-Mac-x64.zip](https://github.com/practiquesdo/siscom-sim-versions/releases/download/programa/SISCOM-Sim-Mac-x64.zip)

  Descomprimeix-lo i arrossega «SISCOM Sim» a Aplicacions. Com que no està signat per Apple, la primera vegada obre el Terminal i enganxa-hi aquesta línia (és només per a aquesta app):

  ```
  xattr -cr "/Applications/SISCOM Sim.app" && codesign --force --deep -s - "/Applications/SISCOM Sim.app"
  ```

  Després obre-la normalment. El Mac et demanarà permís per al micròfon i per a la xarxa local: digues que sí.
- **Windows:** [SISCOM-Sim-Windows.exe](https://github.com/practiquesdo/siscom-sim-versions/releases/download/programa/SISCOM-Sim-Windows.exe). Si surt «Windows ha protegit l'ordinador», clica «Més informació» > «Executa igualment».

Només cal fer-ho una vegada: cada vegada que obres el programa mira si hi ha una versió nova del simulador i la baixa sola (s'aplica la propera vegada que l'obris).

## Què hi ha

- `versio.json`: la versió actual i la llista de fitxers (amb el resum sha256).
- `app/`: la pantalla de contrasenya i el simulador compilat, xifrat (`app/x/`).
- `programa/`: el programa d'escriptori (Electron): micròfon, partides en xarxa local que es troben soles, actualització automàtica.
