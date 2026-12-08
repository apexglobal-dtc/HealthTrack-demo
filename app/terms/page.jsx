export const metadata = { title: 'Terms | Health Track' };

const wrap = { maxWidth: 720, margin: '0 auto', padding: '32px 20px 64px', fontFamily: 'Manrope, system-ui, sans-serif', lineHeight: 1.6, color: '#1d2433' };

export default function Terms() {
  return (
    <main style={wrap}>
      <h1>Health Track test terms (demo)</h1>
      <p>Health Track is in a closed test for invited people. By using it you agree to the following.</p>
      <ul>
        <li>The app is a test version. Features may change, and data may be reset during the test.</li>
        <li>Health Track gives wellness guidance only. It is not medical advice, and it is not a medical device. Talk to a doctor about any health concern.</li>
        <li>You may disconnect your wearables and leave the test at any time.</li>
        <li>How we handle your data is described in the <a href="/privacy">privacy notice</a>.</li>
      </ul>
    </main>
  );
}
