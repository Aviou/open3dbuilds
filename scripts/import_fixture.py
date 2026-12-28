fixture = """'use client';
import {useEffect} from 'react';
import {useWorkbenchStore} from '@/stores/useWorkbenchStore';
import ImportModal from '@/components/studio/ImportModal';
export default function Test(){
  const model=useWorkbenchStore(s=>s.importedModel);
  useEffect(()=>useWorkbenchStore.getState().setImportModalOpen(true),[]);
  return <><ImportModal/><output>{model?.parts.length}</output></>;
}"""
