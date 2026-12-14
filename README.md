# SISCOM Sim · versions

Aquí hi ha només el simulador **compilat** (sense el codi) perquè el programa d'escriptori s'actualitzi sol.

## Instal·lar el programa

- **Mac:** [SISCOM-Sim-Mac.dmg](https://github.com/practiquesdo/siscom-sim-versions/releases/download/programa/SISCOM-Sim-Mac.dmg). Obre'l i arrossega SISCOM Sim a Aplicacions. La primera vegada: clic dret a l'app > Obrir (no està signada per Apple). Si el Mac diu que està malmesa, obre el Terminal i escriu `xattr -cr "/Applications/SISCOM Sim.app"`.
- **Windows:** [SISCOM-Sim-Windows.exe](https://github.com/practiquesdo/siscom-sim-versions/releases/download/programa/SISCOM-Sim-Windows.exe). Si surt «Windows ha protegit l'ordinador», clica «Més informació» > «Executa igualment».

Només cal fer-ho una vegada: cada vegada que obres el programa mira si hi ha una versió nova del simulador i la baixa sola (s'aplica la propera vegada que l'obris).

## Què hi ha

- `versio.json`: la versió actual i la llista de fitxers (amb el resum sha256).
- `app/`: el simulador compilat.
- `programa/`: el programa d'escriptori (Electron): micròfon, partides en xarxa local que es troben soles, actualització automàtica.
