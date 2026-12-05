import {useRef,useState} from 'react';

export function useMemberTask() {
  const lock = useRef(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  async function run(work, success='') {
    if (lock.current) return;
    lock.current=true;
    setBusy(true);
    setMessage('');
    try {
      await work();
      if (success) setMessage(success);
    } catch (error) {
      setMessage(error.message || 'Unable to complete this action.');
    } finally {
      lock.current=false;
      setBusy(false);
    }
  }
  return {busy,message,run,setMessage};
}
