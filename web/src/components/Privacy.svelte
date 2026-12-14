<script lang="ts"></script>

<details>
  <summary>What the server can see</summary>
  <p>Names, expenses, amounts and notes are encrypted on your device. The key is only in the party’s link, after the #, and is never sent to the server.</p>
  <p>Whoever runs this server can still see:</p>
  <ul>
    <li>your IP address, and when you use Spence</li>
    <li>how many people, devices, expenses and payments a party has, how large they are, and which device belongs to which person, but no names</li>
    <li>the day each device and party was last used, and how long the party is kept</li>
  </ul>
  <p>For offline use, each party you open is also kept on your device, along with its link. “Forget this party” removes both.</p>
  <p>Whoever runs it also sends you the app itself. Someone dishonest could change it to read your data, so only use a server you trust, or run your own.</p>
</details>

<style>
  details { font-size: 15px; border-top: 1px solid var(--line); }
  details[open] { display: grid; gap: 10px; }
  summary { min-height: 54px; justify-content: space-between; font-size: 16px; font-weight: 600; }
  p + ul { margin: 0; }
  p { margin-bottom: 10px; }
  ul { margin: 0 0 10px; padding-left: 20px; display: grid; gap: 4px; }
</style>
