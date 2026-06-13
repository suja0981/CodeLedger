# 🚀 CodeLedger

CodeLedger is a powerful Chrome extension that seamlessly integrates your LeetCode journey with GitHub. It automatically pushes your successful submissions directly to your repository, keeping your coding profile active and up-to-date.

But it's more than just a syncing tool—CodeLedger also comes with an **AI-powered coding assistant** built directly into the LeetCode editor to help you learn and optimize your solutions before you submit!

---

## ✨ Key Features

- 🔄 **Automatic Syncing:** Instantly pushes your accepted code (along with a nicely formatted problem description README) to your linked GitHub repository.
- 🤖 **On-Page AI Assistant:** Click the custom AI Analysis button on the floating sidebar. Get instant feedback on your code's time/space complexity, catch hidden bugs, and receive hints *before* you submit!
- 📶 **Robust Offline Queueing:** Internet dropped? GitHub API down? No problem. CodeLedger securely queues your submissions locally and automatically retries them once your connection is restored.
- 🎨 **Modern UI:** Built specifically for the modern LeetCode V2 interface, complete with sleek, dark-mode native modals and Chrome notifications to confirm sync success.
- 🔐 **Bring Your Own Key (BYOK):** Securely provide your own API key (OpenAI, Gemini, Groq, or OpenRouter) for the AI analysis features without relying on third-party backend servers.

---

## 🛠️ Installation (From Source)

CodeLedger is built with vanilla JavaScript, making it extremely lightweight and easy to develop. There are no heavy build steps, Webpack, or Node modules required!

1. Clone this repository to your local machine:
   ```bash
   git clone https://github.com/yourusername/CodeLedger.git
   ```
2. Open Google Chrome and navigate to the Extensions page (`chrome://extensions/`).
3. Toggle on **Developer mode** in the top right corner.
4. Click the **Load unpacked** button in the top left.
5. Select the `CodeLedger` folder that you just cloned.
6. The extension is now installed! 

---

## 🚀 Setup & Usage

### 1. Link Your GitHub
1. Click the CodeLedger extension icon in your Chrome toolbar.
2. Click **Authenticate** to securely log in using the GitHub OAuth Device Flow.
3. Once authenticated, either select an existing repository from the dropdown or type a name to create a brand new one (e.g., `LeetCode-Solutions`).
4. Click **Link Repository**.

### 2. Enable AI Analysis (Optional)
1. Right-click the CodeLedger extension icon and select **Options**.
2. Toggle on **Enable AI Analysis**.
3. Select your provider and paste your API key (e.g. OpenAI, Gemini, Groq, OpenRouter) into the input field.
4. Click **Save Settings**. (The extension will perform a quick validation check to ensure the key is active).

### 3. Start Coding!
- **To get a hint:** While working on a problem on LeetCode, click the **AI Analysis (✦)** button on the floating sidebar. A modal will appear analyzing your current code!
- **To add a note:** Click the **Add Note (✎)** button on the floating sidebar. A modal will appear allowing you to save notes directly to your GitHub repository.
- **To sync:** Simply click LeetCode's native **Submit** button. Once your solution is accepted, Chrome will pop up a native notification confirming that your code has been pushed to GitHub.

---

## 🏗️ Architecture

- **Manifest V3:** Built using the latest Chrome Extension standards.
- **Service Workers:** Uses `background.js` for persistent offline queue management and secure API calls.
- **Isolated Sandbox Escape:** Uses advanced DOM script injection to securely extract live code states directly from LeetCode's Monaco editor instance without relying on brittle DOM selectors.
- **Vanilla JS:** Zero dependencies. Fast, lean, and highly readable.

---

## 📜 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
