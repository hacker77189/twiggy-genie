export default {
  devIndicators:false,
  poweredByHeader:false,
  // Disposable browser runs do not need to serialize a development cache.
  ...(process.env.NODE_ENV==='development'&&process.env.TWIGGY_TEST_SCHEMA?{
    webpack(config){
      config.cache=false
      config.parallelism=2
      return config
    }
  }:{}),
  transpilePackages:['@twiggy/contracts','@twiggy/db','@twiggy/commerce','@twiggy/genie','@twiggy/server'],
  serverExternalPackages:['pg'],
  async rewrites(){
    return ['mcp','healthz','readyz'].map(name=>({source:'/'+name,destination:'/api/'+name}))
  }
}
