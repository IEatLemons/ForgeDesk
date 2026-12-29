import { useEffect, useState } from 'react'
import { Alert, Button, Card, List, Tag, Typography } from 'antd'
import type { Project } from './data'
import type { AppRoute } from './workspace-navigation'
import { projectPage } from './workspace-navigation'
import { useWorkspaceVisible } from './workspace-visibility'

type Summary = { id: string; projectId: string; name: string; state: string; checkedAt: string | null; error?: string | null; stale: boolean }
export function WorkspaceRuntimeSummary({ projects, refreshKey, onNavigate, serversOnly = false }: { projects: Project[]; refreshKey: string; onNavigate: (route: AppRoute) => void; serversOnly?: boolean }): JSX.Element | null {
  const visible = useWorkspaceVisible()
  const [rows, setRows] = useState<Summary[]>([]), [error, setError] = useState('')
  const ids = projects.map(project=>project.id).join('|')
  useEffect(()=>{
    if (!visible) return
    let disposed=false
    setRows([]);setError('')
    // Cache reads only. Visiting a dashboard never starts a server check or a poller.
    async function read(){
      const values:Summary[]=[]
      for(const project of projects){
        if(disposed)return
        const [cached,targets,services]=await Promise.all([window.forgeDesk.readProjectRuntime(project.id),window.forgeDesk.listProjectDeploymentTargets(project.id),serversOnly ? Promise.resolve([]) : window.forgeDesk.listProjectServices(project.id)])
        values.push(...cached.map(item=>({id:item.targetId,projectId:project.id,name:targets.find(target=>target.id===item.targetId)?.displayName||'服务器目标',state:item.error?'未知':({running:'运行中',stopped:'已停止',degraded:'健康异常',unknown:'未知'})[item.state],checkedAt:item.checkedAt,error:item.error,stale:item.stale})))
        for(const service of services){
          const domains=service.domains.filter(domain=>domain.enabled)
          if(!domains.length)values.push({id:service.id,projectId:project.id,name:service.name,state:'未配置健康检查',checkedAt:null,stale:true})
          for(const domain of domains)values.push({id:domain.id,projectId:project.id,name:domain.domain,state:domain.lastStatus==='online'?'在线':domain.lastStatus==='offline'?'离线':domain.lastStatus==='degraded'?'响应异常':'未知',checkedAt:domain.lastCheckedAt||null,error:domain.lastError,stale:!domain.lastCheckedAt||!Number.isFinite(Date.parse(domain.lastCheckedAt))||Date.now()-Date.parse(domain.lastCheckedAt)>600_000})
        }
      }
      if(!disposed)setRows(values)
    }
    void read().catch(error=>{if(!disposed)setError(String(error))})
    return()=>{disposed=true}
  },[ids,refreshKey,visible,serversOnly])
  const attention = serversOnly ? rows : rows.filter(item => item.error || (item.checkedAt && (item.stale || !['在线', '运行中'].includes(item.state))))
  if (!attention.length && !error) return null
  return <Card size={serversOnly ? 'default' : 'small'} title={serversOnly ? '自有服务器 · 最近检查缓存' : '服务提醒'}>{serversOnly && <Typography.Paragraph type="secondary">未配置、过期和读取失败时状态为未知，请进入运行页面查看详情。</Typography.Paragraph>}{error?<Alert type="error" showIcon message="线上状态读取失败" description={error}/>:null}<List dataSource={attention.slice(0,8)} locale={{emptyText:error?'暂无可靠运行数据':rows.length?'最近检查未发现异常；检查时间以运行页面为准':'尚未配置服务或部署目标'}} renderItem={item=><List.Item actions={[<Button key="open" onClick={()=>onNavigate(projectPage(item.projectId,'monitoring'))}>查看运行</Button>]}><List.Item.Meta title={item.name} description={`${projects.find(project=>project.id===item.projectId)?.name??''} · ${item.error|| (item.checkedAt?new Date(item.checkedAt).toLocaleString():'尚未检查')}`} /><Tag color={item.stale?'warning':undefined}>{item.stale?'未检查／过期':item.state}</Tag></List.Item>} /></Card>
}
