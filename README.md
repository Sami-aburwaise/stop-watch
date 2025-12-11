# Speed Stopwatch Project

## Description

The Speed Stopwatch Project is an enhanced stopwatch device built with an ESP32.  
It provides a simple user friendly way to measure speed of grouped players,  
and manage results through a web interface.

---

## Components

- **ESP32** – main controller and Wi-Fi (STA OR AP MODE)
- **VL53L0X ToF IR Sensor** – finish line detection
- **Addressable RGB LEDs** – visual race indicators (start, running, finish)

### Circuit Diagram

<img src="screenshots/circuit-diagram.png" alt="Circuit Diagram" style="display: block;" />

## Software

### 1. ESP32 (Arduino)

- Serve web page and handle websocket connection.
- Controls RGB LEDs (via GPIO).
- Handles finishline detection.
- Store group and players data.

### 2. Web Application

**Frameworks/Libraries:**

- HTML, CSS, JavaScript
- Bootstrap
- Choices.js (searchable player dropdown)

**Features:**

- **Stopwatch Control and Results**  
  Start race, stop race, trigger finish from sensor.  
  <br>
  <img src="screenshots/race-modal.png" alt="Stopwatch Tab" width="400" height="auto" />

- **Player & Group Management**  
  Create, rename, delete groups. Add/remove players in groups.  
  <br>
  <img src="screenshots/players-tab.png" alt="Players Tab" width="400" height="auto" />

- **Settings**  
  Manage app preferences and other options.  
  <br>
  <img src="screenshots/settings-tab.png" alt="Settings Tab" width="400" height="auto" />

---

## Operation Steps

1. place the device on finish line.
2. Select distance and player in the web app.
3. Click **Start** → LED goes **Red → Green**.
4. Player runs toward finish line.
5. sensor detects crossing → LED turns **Blue**, timer stops.
6. Speed is calculated and stored.
7. LED resets to **Red** for the next race.
