using System;
using System.Threading.Tasks;

namespace SainStudy {
    internal static class Host {
        internal static string LocalRuntime { get { return null; } }
        internal const string LocalVersion = "0.0.0.0";
        internal static string LocalHome { get { return Program.Home; } }
        internal const string PortableHome = "http://127.0.0.1:18135/";
        internal static bool IsLocal { get { return new Uri(Program.Home).IsLoopback; } }
        internal static bool IsPortable { get { return Program.Home == PortableHome; } }
        internal static bool IsDirect(Uri url) {
            return IsLocal && IsStudy(url);
        }
        internal static bool IsStudy(Uri url) {
            var home = new Uri(Program.Home);
            return url.IsAbsoluteUri && url.UserInfo.Length==0 &&
                url.Scheme==home.Scheme && url.Host==home.Host && url.Port==home.Port;
        }
        internal static Task<string> ChooseEndpoint(Action<string> status, Func<bool> cancelled) {
            var target = new Uri(Program.Home);
            if (target.UserInfo.Length>0 || target.AbsolutePath!="/" || target.Query!="" || target.Fragment!="" ||
                !(target.Scheme=="https" || (target.Scheme=="http" && target.IsLoopback)))
                throw new ArgumentException("STUDY_ORIGIN 需要 HTTPS 站点或本机地址。");
            return Task.FromResult(Program.Home);
        }
    }
}
